import re
import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, EmailStr, Field, SecretStr, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentContext, require_permission
from app.core.exceptions import NotFoundException, TurfOSException
from app.models.bookings import Booking, BookingPart, BookingPayment, Customer, PricingRule
from app.models.events import EventBooking, EventEnquiry, Organization
from app.models.finance import CashClosing, Expense
from app.models.operations import Ground, GroundPart, Venue
from app.models.phase4 import BookingQRCode, Membership, MembershipPlan
from app.models.saas import AuditLog, Sport
from app.services.audit_service import record_audit_log
from app.services.booking_service import create_booking_with_conflict_check
from app.services.configuration_service import (
    SETTINGS_SCHEMAS,
    TenantSettingsUpdate,
    resolve_owner_settings,
)
from app.services.razorpay_gateway import (
    PaymentGatewayError,
    PaymentGatewayNotConfigured,
    RazorpayRouteGateway,
    get_razorpay_gateway,
)

router = APIRouter(prefix="/owner", tags=["Owner Operations"])


class GroundCreate(BaseModel):
    venue_id: uuid.UUID
    name: str
    surface_type: str | None = None
    parts_count: int = 1


class GroundUpdate(BaseModel):
    name: str | None = None
    surface_type: str | None = None
    parts_count: int | None = None
    price_mode: Literal["HOURLY", "DAILY"] | None = None
    hourly_rate: float | None = Field(default=None, ge=0)
    daily_rate: float | None = Field(default=None, ge=0)


class PricingCreate(BaseModel):
    ground_id: uuid.UUID
    sport_id: uuid.UUID | None = None
    price_mode: Literal["HOURLY", "DAILY"] = "HOURLY"
    hourly_rate: float | None = Field(default=None, ge=0)
    daily_rate: float | None = Field(default=None, ge=0)
    whole_ground_rate: float | None = None

    @model_validator(mode="after")
    def require_selected_rate(self) -> "PricingCreate":
        if self.price_mode == "HOURLY" and (self.hourly_rate is None or self.hourly_rate <= 0):
            raise ValueError("A positive hourly_rate is required for hourly pricing")
        if self.price_mode == "DAILY" and (self.daily_rate is None or self.daily_rate <= 0):
            raise ValueError("A positive daily_rate is required for daily pricing")
        return self


class CustomerCreate(BaseModel):
    name: str
    phone: str
    email: str | None = None
    notes: str | None = None


class BookingCreate(BaseModel):
    venue_id: uuid.UUID
    ground_id: uuid.UUID
    part_ids: list[uuid.UUID] = []
    customer_id: uuid.UUID | None = None
    sport_id: uuid.UUID | None = None
    start_time: datetime
    end_time: datetime
    booking_type: str = "WALKIN"
    discount_amount: float = 0.0
    amount_received: float = 0.0
    payment_method: str = "CASH"
    notes: str | None = None


class PaymentCreate(BaseModel):
    booking_id: uuid.UUID
    amount: float
    method: str = "CASH"
    reference: str | None = None


class RoutePayoutOnboarding(BaseModel):
    legal_business_name: str = Field(min_length=4, max_length=200)
    business_type: Literal[
        "individual",
        "proprietorship",
        "partnership",
        "llp",
        "private_limited",
        "public_limited",
        "trust",
        "society",
    ]
    email: EmailStr
    phone: str = Field(min_length=8, max_length=15, pattern=r"^\+?[0-9]{8,15}$")
    account_holder_name: str = Field(min_length=4, max_length=120)
    account_number: SecretStr = Field(repr=False)
    ifsc: SecretStr = Field(repr=False)
    pan: SecretStr | None = Field(default=None, repr=False)
    terms_accepted: bool

    @field_validator("account_number")
    @classmethod
    def validate_account_number(cls, value: SecretStr) -> SecretStr:
        if re.fullmatch(r"[0-9]{5,20}", value.get_secret_value()) is None:
            raise ValueError("Bank account number must contain 5 to 20 digits.")
        return value

    @field_validator("ifsc")
    @classmethod
    def normalize_ifsc(cls, value: SecretStr) -> SecretStr:
        normalized = value.get_secret_value().upper()
        if re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", normalized) is None:
            raise ValueError("Invalid IFSC code.")
        return SecretStr(normalized)

    @field_validator("pan")
    @classmethod
    def normalize_pan(cls, value: SecretStr | None) -> SecretStr | None:
        if not value:
            return value
        normalized = value.get_secret_value().upper()
        if re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", normalized) is None:
            raise ValueError("Invalid PAN.")
        return SecretStr(normalized)

    @model_validator(mode="after")
    def validate_onboarding(self) -> "RoutePayoutOnboarding":
        if not self.terms_accepted:
            raise ValueError("Razorpay terms must be accepted.")
        if self.business_type != "individual" and self.pan is None:
            raise ValueError("PAN is required for registered business types.")
        return self


@router.get("/dashboard")
async def owner_dashboard(
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    total_bookings = await db.scalar(
        select(func.count(Booking.id)).where(Booking.tenant_id == ctx.tenant_id, Booking.booking_type != "BLOCK")
    ) or 0
    gross_booking_value = await db.scalar(
        select(func.coalesce(func.sum(Booking.final_amount), 0)).where(
            Booking.tenant_id == ctx.tenant_id, Booking.status != "CANCELLED"
        )
    ) or 0
    amount_collected = await db.scalar(
        select(func.coalesce(func.sum(BookingPayment.amount), 0)).where(
            BookingPayment.tenant_id == ctx.tenant_id, BookingPayment.status == "PAID"
        )
    ) or 0
    active_grounds = await db.scalar(
        select(func.count(Ground.id)).where(Ground.tenant_id == ctx.tenant_id, Ground.is_active.is_(True))
    ) or 0
    total_customers = await db.scalar(
        select(func.count(Customer.id)).where(Customer.tenant_id == ctx.tenant_id, Customer.is_active.is_(True))
    ) or 0

    return {
        "bookings": {"total": total_bookings},
        "revenue": {
            "gross_booking_value": float(gross_booking_value),
            "amount_collected": float(amount_collected),
            "pending_collection": max(0.0, float(gross_booking_value) - float(amount_collected)),
        },
        "business": {
            "active_grounds": active_grounds,
            "total_customers": total_customers,
        },
    }


@router.get("/grounds")
async def list_grounds(
    ctx: CurrentContext = Depends(require_permission("grounds.read")),
    db: AsyncSession = Depends(get_db),
):
    grounds = (await db.execute(select(Ground).where(Ground.tenant_id == ctx.tenant_id))).scalars().all()
    result = []
    for g in grounds:
        parts = (await db.execute(select(GroundPart).where(GroundPart.ground_id == g.id))).scalars().all()
        result.append({
            "id": str(g.id),
            "venue_id": str(g.venue_id),
            "name": g.name,
            "surface_type": g.surface_type,
            "parts_count": g.parts_count,
            "parts": [{"id": str(p.id), "name": p.name, "part_index": p.part_index} for p in parts],
        })
    return result


@router.post("/grounds", status_code=201)
async def create_ground(
    body: GroundCreate,
    ctx: CurrentContext = Depends(require_permission("grounds.write")),
    db: AsyncSession = Depends(get_db),
):
    venue = await db.get(Venue, body.venue_id)
    if not venue or venue.tenant_id != ctx.tenant_id:
        raise NotFoundException("Venue not found")

    ground = Ground(
        tenant_id=ctx.tenant_id,
        venue_id=body.venue_id,
        name=body.name,
        surface_type=body.surface_type,
        parts_count=max(1, body.parts_count),
    )
    db.add(ground)
    await db.flush()

    parts = []
    for i in range(1, ground.parts_count + 1):
        p = GroundPart(tenant_id=ctx.tenant_id, ground_id=ground.id, name=f"Part {i}", part_index=i)
        db.add(p)
        parts.append(p)
    await db.flush()

    return {"id": str(ground.id), "name": ground.name, "parts_created": len(parts)}


@router.patch("/grounds/{ground_id}")
async def update_ground_and_pricing(
    ground_id: uuid.UUID,
    body: GroundUpdate,
    ctx: CurrentContext = Depends(require_permission("grounds.write")),
    db: AsyncSession = Depends(get_db),
):
    ground = await db.get(Ground, ground_id)
    if not ground or ground.tenant_id != ctx.tenant_id:
        raise NotFoundException("Ground not found")

    if body.name is not None:
        ground.name = body.name.strip() or ground.name
    if body.surface_type is not None:
        ground.surface_type = body.surface_type.strip()
    if body.parts_count is not None:
        new_count = max(1, body.parts_count)
        existing_parts = (
            await db.execute(select(GroundPart).where(GroundPart.ground_id == ground.id))
        ).scalars().all()
        for idx in range(len(existing_parts) + 1, new_count + 1):
            db.add(GroundPart(tenant_id=ctx.tenant_id, ground_id=ground.id, name=f"Part {idx}", part_index=idx))
        ground.parts_count = new_count

    rule = (
        await db.execute(
            select(PricingRule).where(
                PricingRule.tenant_id == ctx.tenant_id,
                PricingRule.ground_id == ground.id,
                PricingRule.sport_id.is_(None),
                PricingRule.is_active.is_(True),
            )
        )
    ).scalars().first()
    if any(value is not None for value in (body.price_mode, body.hourly_rate, body.daily_rate)):
        price_mode = body.price_mode or (rule.price_mode if rule else "HOURLY")
        hourly_rate = body.hourly_rate if body.hourly_rate is not None else float(rule.hourly_rate) if rule else 0.0
        daily_rate = body.daily_rate if body.daily_rate is not None else float(rule.daily_rate) if rule and rule.daily_rate is not None else None
        if price_mode == "HOURLY" and hourly_rate <= 0:
            raise TurfOSException(400, "A positive hourly rate is required", "missing_hourly_price")
        if price_mode == "DAILY" and (daily_rate is None or daily_rate <= 0):
            raise TurfOSException(400, "A positive daily rate is required", "missing_daily_price")
        if rule:
            rule.price_mode = price_mode
            rule.hourly_rate = hourly_rate
            rule.daily_rate = daily_rate
        else:
            rule = PricingRule(
                tenant_id=ctx.tenant_id,
                ground_id=ground.id,
                price_mode=price_mode,
                hourly_rate=hourly_rate,
                daily_rate=daily_rate,
            )
            db.add(rule)

    await db.flush()
    await record_audit_log(
        db,
        action="ground.updated",
        entity_type="ground",
        entity_id=str(ground.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
    )
    return {
        "id": str(ground.id),
        "name": ground.name,
        "surface_type": ground.surface_type,
        "parts_count": ground.parts_count,
        "hourly_rate": float(rule.hourly_rate) if rule else 0.0,
        "price_mode": rule.price_mode if rule else "HOURLY",
        "daily_rate": float(rule.daily_rate) if rule and rule.daily_rate is not None else None,
    }


@router.post("/pricing", status_code=201)
async def create_pricing_rule(
    body: PricingCreate,
    ctx: CurrentContext = Depends(require_permission("grounds.write")),
    db: AsyncSession = Depends(get_db),
):
    ground = await db.get(Ground, body.ground_id)
    if not ground or ground.tenant_id != ctx.tenant_id:
        raise NotFoundException("Ground not found")
    if body.sport_id:
        sport = await db.get(Sport, body.sport_id)
        if not sport or not sport.is_active:
            raise TurfOSException(400, "Sport is not available", "invalid_sport")

    sport_rule_filter = (
        PricingRule.sport_id.is_(None)
        if body.sport_id is None
        else PricingRule.sport_id == body.sport_id
    )
    rule = (
        await db.execute(
            select(PricingRule).where(
                PricingRule.tenant_id == ctx.tenant_id,
                PricingRule.ground_id == body.ground_id,
                sport_rule_filter,
                PricingRule.is_active.is_(True),
            )
        )
    ).scalars().first()
    if rule is None:
        rule = PricingRule(
            tenant_id=ctx.tenant_id,
            ground_id=body.ground_id,
            sport_id=body.sport_id,
            price_mode=body.price_mode,
            hourly_rate=body.hourly_rate or 0,
            daily_rate=body.daily_rate,
            whole_ground_rate=body.whole_ground_rate,
        )
        db.add(rule)
    else:
        rule.price_mode = body.price_mode
        if body.hourly_rate is not None:
            rule.hourly_rate = body.hourly_rate
        if body.daily_rate is not None:
            rule.daily_rate = body.daily_rate
        if body.whole_ground_rate is not None:
            rule.whole_ground_rate = body.whole_ground_rate
    await db.flush()
    return {
        "id": str(rule.id),
        "price_mode": rule.price_mode,
        "hourly_rate": float(rule.hourly_rate),
        "daily_rate": float(rule.daily_rate) if rule.daily_rate is not None else None,
    }


@router.get("/customers")
async def list_customers(
    search: str | None = None,
    ctx: CurrentContext = Depends(require_permission("customers.read")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Customer).where(Customer.tenant_id == ctx.tenant_id)
    if search:
        stmt = stmt.where(Customer.name.ilike(f"%{search}%") | Customer.phone.ilike(f"%{search}%"))
    items = (await db.execute(stmt)).scalars().all()
    return [{"id": str(c.id), "name": c.name, "phone": c.phone, "email": c.email} for c in items]


@router.post("/customers", status_code=201)
async def create_customer(
    body: CustomerCreate,
    ctx: CurrentContext = Depends(require_permission("customers.write")),
    db: AsyncSession = Depends(get_db),
):
    existing = (
        await db.execute(
            select(Customer).where(Customer.tenant_id == ctx.tenant_id, Customer.phone == body.phone)
        )
    ).scalar_one_or_none()
    if existing:
        return {"id": str(existing.id), "name": existing.name, "phone": existing.phone, "reused": True}

    cust = Customer(tenant_id=ctx.tenant_id, name=body.name, phone=body.phone, email=body.email, notes=body.notes)
    db.add(cust)
    await db.flush()
    return {"id": str(cust.id), "name": cust.name, "phone": cust.phone, "reused": False}


@router.get("/bookings")
async def list_bookings(
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    items = (
        await db.execute(
            select(Booking).where(Booking.tenant_id == ctx.tenant_id).order_by(Booking.start_time.desc()).limit(100)
        )
    ).scalars().all()
    return [
        {
            "id": str(b.id),
            "ground_id": str(b.ground_id),
            "booking_type": b.booking_type,
            "status": b.status,
            "payment_status": b.payment_status,
            "start_time": b.start_time.isoformat(),
            "end_time": b.end_time.isoformat(),
            "final_amount": float(b.final_amount),
        }
        for b in items
    ]


@router.post("/bookings", status_code=201)
async def create_booking(
    body: BookingCreate,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    booking = await create_booking_with_conflict_check(
        db,
        tenant_id=ctx.tenant_id,
        venue_id=body.venue_id,
        ground_id=body.ground_id,
        part_ids=body.part_ids,
        customer_id=body.customer_id,
        sport_id=body.sport_id,
        start_time=body.start_time,
        end_time=body.end_time,
        booking_type=body.booking_type,
        discount_amount=body.discount_amount,
        amount_received=body.amount_received,
        payment_method=body.payment_method,
        notes=body.notes,
        created_by_user_id=ctx.user.id,
    )
    await record_audit_log(
        db,
        action="booking.created",
        entity_type="booking",
        entity_id=str(booking.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        new_value={"booking_type": booking.booking_type, "final_amount": float(booking.final_amount)},
    )
    return {
        "id": str(booking.id),
        "status": booking.status,
        "payment_status": booking.payment_status,
        "final_amount": float(booking.final_amount),
    }


@router.post("/bookings/{booking_id}/cancel")
async def cancel_booking(
    booking_id: uuid.UUID,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    booking = await db.get(Booking, booking_id)
    if not booking or booking.tenant_id != ctx.tenant_id:
        raise NotFoundException("Booking not found")
    booking.status = "CANCELLED"
    parts = (await db.execute(select(BookingPart).where(BookingPart.booking_id == booking.id))).scalars().all()
    for p in parts:
        p.is_active = False
    await record_audit_log(
        db,
        action="booking.cancelled",
        entity_type="booking",
        entity_id=str(booking.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
    )
    return {"id": str(booking.id), "status": booking.status}


class QRCreateRequest(BaseModel):
    ground_id: uuid.UUID | None = None
    title: str = "Scan to Book Your Game"


@router.get("/qr-codes")
async def list_qr_codes(
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    qrs = (await db.execute(select(BookingQRCode).where(BookingQRCode.tenant_id == ctx.tenant_id))).scalars().all()
    return [
        {
            "id": str(q.id),
            "ground_id": str(q.ground_id) if q.ground_id else None,
            "token": q.token,
            "title": q.title,
            "is_active": q.is_active,
            "scans_count": q.scans_count,
            "created_at": q.created_at.isoformat(),
        }
        for q in qrs
    ]


@router.post("/qr-codes", status_code=201)
async def create_qr_code(
    body: QRCreateRequest,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    import secrets
    qr = BookingQRCode(
        tenant_id=ctx.tenant_id,
        ground_id=body.ground_id,
        token=secrets.token_urlsafe(12),
        title=body.title,
    )
    db.add(qr)
    await db.flush()
    return {"id": str(qr.id), "token": qr.token, "title": qr.title, "is_active": qr.is_active}


@router.post("/qr-codes/{qr_id}/toggle")
async def toggle_qr_code(
    qr_id: uuid.UUID,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    qr = await db.get(BookingQRCode, qr_id)
    if not qr or qr.tenant_id != ctx.tenant_id:
        raise NotFoundException("QR code not found")
    qr.is_active = not qr.is_active
    return {"id": str(qr.id), "is_active": qr.is_active}


@router.get("/venues/overview")
async def venues_overview(
    ctx: CurrentContext = Depends(require_permission("venues.read")),
    db: AsyncSession = Depends(get_db),
):
    """Multi-sport venue, ground, pricing, and performance overview."""
    today = datetime.now(timezone.utc).date()
    day_start = datetime.combine(today, time.min, tzinfo=timezone.utc)
    day_end = datetime.combine(today, time.max, tzinfo=timezone.utc)

    venues = (await db.execute(select(Venue).where(Venue.tenant_id == ctx.tenant_id, Venue.is_active.is_(True)))).scalars().all()
    grounds = (await db.execute(select(Ground).where(Ground.tenant_id == ctx.tenant_id, Ground.is_active.is_(True)))).scalars().all()
    bookings = (await db.execute(select(Booking).where(Booking.tenant_id == ctx.tenant_id, Booking.status != "CANCELLED"))).scalars().all()

    today_bookings = [
        b for b in bookings
        if day_start <= (b.start_time.replace(tzinfo=timezone.utc) if b.start_time.tzinfo is None else b.start_time) <= day_end
    ]
    total_slots_today = len(grounds) * 16
    occupied_today = sum(int((b.end_time - b.start_time).total_seconds() // 3600) for b in today_bookings)
    available_slots_today = max(0, total_slots_today - occupied_today)

    venue_list = []
    for v in venues:
        v_grounds = [g for g in grounds if g.venue_id == v.id]
        v_today = [b for b in today_bookings if b.venue_id == v.id]
        venue_list.append({
            "id": str(v.id),
            "name": v.name,
            "city": v.city,
            "address": v.address,
            "grounds_count": len(v_grounds),
            "today_bookings": len(v_today),
            "today_revenue": sum(float(b.final_amount) for b in v_today),
            "is_active": v.is_active,
        })

    ground_list = []
    for g in grounds:
        rules = (
            await db.execute(
                select(PricingRule).where(
                    PricingRule.tenant_id == ctx.tenant_id,
                    PricingRule.ground_id == g.id,
                    PricingRule.is_active.is_(True),
                )
            )
        ).scalars().all()
        rule = next((item for item in rules if item.sport_id is None), rules[0] if rules else None)
        g_bookings = [b for b in bookings if b.ground_id == g.id and b.booking_type != "BLOCK"]
        ground_list.append({
            "id": str(g.id),
            "venue_id": str(g.venue_id),
            "name": g.name,
            "surface_type": g.surface_type or "Multi-Sport Turf",
            "parts_count": g.parts_count,
            "hourly_rate": float(rule.hourly_rate) if rule else 0.0,
            "price_mode": rule.price_mode if rule else "HOURLY",
            "daily_rate": float(rule.daily_rate) if rule and rule.daily_rate is not None else None,
            "total_bookings": len(g_bookings),
            "completed_games": sum(1 for b in g_bookings if b.status == "COMPLETED"),
            "total_revenue": sum(float(b.final_amount) for b in g_bookings),
        })

    return {
        "summary": {
            "total_venues": len(venues),
            "total_grounds": len(grounds),
            "active_sports": max(1, len(grounds)),
            "available_slots_today": available_slots_today,
        },
        "venues": venue_list,
        "grounds": ground_list,
    }


@router.get("/customers/intelligence")
async def customers_intelligence(
    search: str | None = None,
    segment: str | None = None,
    ctx: CurrentContext = Depends(require_permission("customers.read")),
    db: AsyncSession = Depends(get_db),
):
    """Customer intelligence: summary metrics, segmentation, and outstanding dues."""
    now = datetime.now(timezone.utc)
    month_start = datetime(now.year, now.month, 1, tzinfo=timezone.utc)
    cutoff_90d = now - timedelta(days=90)

    c_stmt = select(Customer).where(Customer.tenant_id == ctx.tenant_id, Customer.is_active.is_(True))
    if search:
        c_stmt = c_stmt.where(Customer.name.ilike(f"%{search}%") | Customer.phone.ilike(f"%{search}%"))
    customers = (await db.execute(c_stmt)).scalars().all()

    bookings = (await db.execute(select(Booking).where(Booking.tenant_id == ctx.tenant_id))).scalars().all()
    payments = (await db.execute(select(BookingPayment).where(BookingPayment.tenant_id == ctx.tenant_id, BookingPayment.status == "PAID"))).scalars().all()

    paid_by_booking: dict[uuid.UUID, float] = {}
    for p in payments:
        paid_by_booking[p.booking_id] = paid_by_booking.get(p.booking_id, 0.0) + float(p.amount)

    enriched = []
    repeat_count = 0
    new_this_month = 0
    total_dues = 0.0

    for c in customers:
        c_bookings = [b for b in bookings if b.customer_id == c.id and b.status != "CANCELLED"]
        completed = [b for b in c_bookings if b.status == "COMPLETED"]
        recent_90d = [
            b for b in c_bookings
            if (b.start_time.replace(tzinfo=timezone.utc) if b.start_time.tzinfo is None else b.start_time) >= cutoff_90d
        ]
        total_val = sum(float(b.final_amount) for b in c_bookings)
        paid_val = sum(paid_by_booking.get(b.id, 0.0) for b in c_bookings)
        outstanding = max(0.0, total_val - paid_val)

        if len(c_bookings) >= 2:
            repeat_count += 1
        c_created = c.created_at.replace(tzinfo=timezone.utc) if c.created_at.tzinfo is None else c.created_at
        if c_created >= month_start:
            new_this_month += 1
        total_dues += outstanding

        if len(recent_90d) >= 4:
            ctype = "REGULAR"
        elif len(c_bookings) >= 2:
            ctype = "REPEAT"
        elif len(c_bookings) >= 1 and len(recent_90d) == 0:
            ctype = "INACTIVE"
        else:
            ctype = "NEW"

        last_dt = max((b.start_time for b in c_bookings), default=None)

        if segment == "repeat" and len(c_bookings) < 2:
            continue
        if segment == "regular" and ctype != "REGULAR":
            continue
        if segment == "inactive" and ctype != "INACTIVE":
            continue
        if segment == "dues" and outstanding <= 0:
            continue

        enriched.append({
            "id": str(c.id),
            "name": c.name,
            "phone": c.phone,
            "email": c.email,
            "total_bookings": len(c_bookings),
            "completed_bookings": len(completed),
            "total_booking_value": total_val,
            "amount_paid": paid_val,
            "outstanding_balance": outstanding,
            "last_booking_date": last_dt.isoformat() if last_dt else None,
            "customer_type": ctype,
        })

    return {
        "summary": {
            "total_customers": len(customers),
            "repeat_customers": repeat_count,
            "new_this_month": new_this_month,
            "outstanding_dues": total_dues,
        },
        "customers": enriched,
    }


@router.get("/customers/{customer_id}/profile")
async def customer_profile(
    customer_id: uuid.UUID,
    ctx: CurrentContext = Depends(require_permission("customers.read")),
    db: AsyncSession = Depends(get_db),
):
    cust = await db.get(Customer, customer_id)
    if not cust or cust.tenant_id != ctx.tenant_id:
        raise NotFoundException("Customer not found")

    bookings = (
        await db.execute(
            select(Booking).where(Booking.tenant_id == ctx.tenant_id, Booking.customer_id == cust.id).order_by(Booking.start_time.desc())
        )
    ).scalars().all()
    return {
        "customer": {"id": str(cust.id), "name": cust.name, "phone": cust.phone, "email": cust.email, "notes": cust.notes},
        "bookings": [
            {
                "id": str(b.id),
                "booking_type": b.booking_type,
                "status": b.status,
                "payment_status": b.payment_status,
                "start_time": b.start_time.isoformat(),
                "final_amount": float(b.final_amount),
            }
            for b in bookings
        ],
    }


class BrandingUpdate(BaseModel):
    display_name: str
    tagline: str | None = None
    logo_url: str | None = None
    primary_brand_color: str | None = "#18330C"
    contact_phone: str | None = None
    default_language: str = "en"


@router.get("/branding")
async def get_branding(
    ctx: CurrentContext = Depends(require_permission("venues.read")),
    db: AsyncSession = Depends(get_db),
):
    from app.models.tenant import Tenant
    tenant = await db.get(Tenant, ctx.tenant_id)
    if not tenant:
        raise NotFoundException("Tenant not found")
    s = tenant.settings or {}
    return {
        "display_name": s.get("display_name") or tenant.name,
        "tagline": s.get("tagline") or "",
        "logo_url": s.get("logo_url") or "",
        "primary_brand_color": s.get("primary_brand_color") or "#18330C",
        "contact_phone": s.get("contact_phone") or "",
        "default_language": tenant.default_language,
    }


@router.patch("/branding")
async def update_branding(
    body: BrandingUpdate,
    ctx: CurrentContext = Depends(require_permission("settings.write")),
    db: AsyncSession = Depends(get_db),
):
    from app.models.tenant import Tenant
    tenant = await db.get(Tenant, ctx.tenant_id)
    if not tenant:
        raise NotFoundException("Tenant not found")
    new_settings = dict(tenant.settings or {})
    new_settings.update({
        "display_name": body.display_name[:60],
        "tagline": (body.tagline or "")[:100],
        "logo_url": body.logo_url or "",
        "primary_brand_color": body.primary_brand_color or "#18330C",
        "contact_phone": body.contact_phone or "",
    })
    tenant.settings = new_settings
    tenant.default_language = body.default_language
    await record_audit_log(
        db,
        action="tenant.branding_updated",
        entity_type="tenant",
        entity_id=str(tenant.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        new_value={"display_name": new_settings["display_name"]},
    )
    return await get_branding(ctx=ctx, db=db)


class ExpenseCreate(BaseModel):
    title: str
    category: str
    amount: float
    expense_date: date
    payment_method: str = "UPI"
    paid_to: str | None = None
    notes: str | None = None


class CashClosingCreate(BaseModel):
    closing_date: date
    opening_cash: float = 0.0
    actual_closing: float
    explanation: str | None = None


@router.get("/finance/overview")
async def finance_overview(
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    today = now.date()
    month_start = date(today.year, today.month, 1)

    bookings = (await db.execute(select(Booking).where(Booking.tenant_id == ctx.tenant_id, Booking.status != "CANCELLED"))).scalars().all()
    payments = (await db.execute(select(BookingPayment).where(BookingPayment.tenant_id == ctx.tenant_id, BookingPayment.status == "PAID").order_by(BookingPayment.created_at.desc()))).scalars().all()
    expenses = (await db.execute(select(Expense).where(Expense.tenant_id == ctx.tenant_id).order_by(Expense.expense_date.desc()))).scalars().all()
    closings = (await db.execute(select(CashClosing).where(CashClosing.tenant_id == ctx.tenant_id).order_by(CashClosing.closing_date.desc()).limit(10))).scalars().all()

    paid_by_booking: dict[uuid.UUID, float] = {}
    for p in payments:
        paid_by_booking[p.booking_id] = paid_by_booking.get(p.booking_id, 0.0) + float(p.amount)

    today_booking_value = sum(
        float(b.final_amount) for b in bookings
        if (b.start_time.replace(tzinfo=timezone.utc) if b.start_time.tzinfo is None else b.start_time).date() == today
    )
    today_collections = sum(
        float(p.amount) for p in payments
        if (p.created_at.replace(tzinfo=timezone.utc) if p.created_at.tzinfo is None else p.created_at).date() == today
    )
    monthly_collections = sum(
        float(p.amount) for p in payments
        if (p.created_at.replace(tzinfo=timezone.utc) if p.created_at.tzinfo is None else p.created_at).date() >= month_start
    )
    monthly_expenses = sum(float(e.amount) for e in expenses if e.expense_date >= month_start)

    pending_bookings = []
    pending_total = 0.0
    for b in bookings:
        paid = paid_by_booking.get(b.id, 0.0)
        bal = max(0.0, float(b.final_amount) - paid)
        if bal > 0 and b.payment_status != "PAID":
            pending_total += bal
            pending_bookings.append({
                "id": str(b.id),
                "start_time": b.start_time.isoformat(),
                "final_amount": float(b.final_amount),
                "amount_paid": paid,
                "balance_due": bal,
                "payment_status": b.payment_status,
            })

    return {
        "summary": {
            "today_booking_value": today_booking_value,
            "today_collections": today_collections,
            "pending_collections": pending_total,
            "monthly_collections": monthly_collections,
            "monthly_expenses": monthly_expenses,
            "operating_surplus": monthly_collections - monthly_expenses,
        },
        "pending_bookings": pending_bookings,
        "transactions": [
            {
                "id": str(p.id),
                "booking_id": str(p.booking_id),
                "amount": float(p.amount),
                "method": p.method,
                "status": p.status,
                "reference": p.reference,
                "created_at": p.created_at.isoformat(),
            }
            for p in payments[:50]
        ],
        "expenses": [
            {
                "id": str(e.id),
                "title": e.title,
                "category": e.category,
                "amount": float(e.amount),
                "expense_date": e.expense_date.isoformat(),
                "payment_method": e.payment_method,
            }
            for e in expenses[:50]
        ],
        "cash_closings": [
            {
                "id": str(c.id),
                "closing_date": c.closing_date.isoformat(),
                "expected_closing": float(c.expected_closing),
                "actual_closing": float(c.actual_closing),
                "difference": float(c.difference),
                "explanation": c.explanation,
            }
            for c in closings
        ],
    }


@router.post("/finance/expenses", status_code=201)
async def create_expense(
    body: ExpenseCreate,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    exp = Expense(tenant_id=ctx.tenant_id, recorded_by_user_id=ctx.user.id, **body.model_dump())
    db.add(exp)
    await db.flush()
    await record_audit_log(
        db,
        action="expense.recorded",
        entity_type="expense",
        entity_id=str(exp.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        new_value={"title": exp.title, "amount": float(exp.amount)},
    )
    return {"id": str(exp.id), "title": exp.title, "amount": float(exp.amount)}


@router.post("/finance/cash-closing", status_code=201)
async def create_cash_closing(
    body: CashClosingCreate,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    payments = (await db.execute(select(BookingPayment).where(BookingPayment.tenant_id == ctx.tenant_id, BookingPayment.method == "CASH", BookingPayment.status == "PAID"))).scalars().all()
    expenses = (await db.execute(select(Expense).where(Expense.tenant_id == ctx.tenant_id, Expense.payment_method == "CASH", Expense.expense_date == body.closing_date))).scalars().all()

    cash_collected = sum(
        float(p.amount) for p in payments
        if (p.created_at.replace(tzinfo=timezone.utc) if p.created_at.tzinfo is None else p.created_at).date() == body.closing_date
    )
    cash_expenses = sum(float(e.amount) for e in expenses)
    expected = body.opening_cash + cash_collected - cash_expenses
    diff = body.actual_closing - expected

    closing = CashClosing(
        tenant_id=ctx.tenant_id,
        closing_date=body.closing_date,
        opening_cash=body.opening_cash,
        cash_collected=cash_collected,
        cash_expenses=cash_expenses,
        expected_closing=expected,
        actual_closing=body.actual_closing,
        difference=diff,
        explanation=body.explanation,
        recorded_by_user_id=ctx.user.id,
    )
    db.add(closing)
    await db.flush()
    return {"id": str(closing.id), "expected_closing": expected, "actual_closing": body.actual_closing, "difference": diff}


@router.get("/reports/overview")
async def reports_overview(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    venue_id: uuid.UUID | None = Query(default=None),
    ground_id: uuid.UUID | None = Query(default=None),
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    today = datetime.now(timezone.utc).date()
    s_date = start_date or today
    e_date = end_date or today
    range_start = datetime.combine(s_date, time.min, tzinfo=timezone.utc)
    range_end = datetime.combine(e_date, time.max, tzinfo=timezone.utc)

    g_stmt = select(Ground).where(Ground.tenant_id == ctx.tenant_id, Ground.is_active.is_(True))
    if venue_id:
        g_stmt = g_stmt.where(Ground.venue_id == venue_id)
    if ground_id:
        g_stmt = g_stmt.where(Ground.id == ground_id)
    grounds = (await db.execute(g_stmt)).scalars().all()

    b_stmt = select(Booking).where(
        Booking.tenant_id == ctx.tenant_id,
        Booking.start_time >= range_start,
        Booking.start_time <= range_end,
    )
    if venue_id:
        b_stmt = b_stmt.where(Booking.venue_id == venue_id)
    if ground_id:
        b_stmt = b_stmt.where(Booking.ground_id == ground_id)
    bookings = (await db.execute(b_stmt)).scalars().all()

    valid = [b for b in bookings if b.status != "CANCELLED" and b.booking_type != "BLOCK"]
    cancelled = [b for b in bookings if b.status == "CANCELLED"]
    booking_value = sum(float(b.final_amount) for b in valid)
    cancelled_value = sum(float(b.final_amount) for b in cancelled)

    booking_ids = [b.id for b in valid]
    collected = 0.0
    if booking_ids:
        collected = float(
            await db.scalar(
                select(func.coalesce(func.sum(BookingPayment.amount), 0)).where(
                    BookingPayment.booking_id.in_(booking_ids),
                    BookingPayment.status == "PAID",
                )
            )
            or 0
        )
    pending = max(0.0, booking_value - collected)

    expenses = float(
        await db.scalar(
            select(func.coalesce(func.sum(Expense.amount), 0)).where(
                Expense.tenant_id == ctx.tenant_id,
                Expense.expense_date >= s_date,
                Expense.expense_date <= e_date,
            )
        )
        or 0
    )

    days_count = max(1, (e_date - s_date).days + 1)
    total_avail_hours = len(grounds) * 16.0 * days_count
    booked_hours = sum((b.end_time - b.start_time).total_seconds() / 3600.0 for b in valid)
    util_pct = round((booked_hours / total_avail_hours) * 100, 1) if total_avail_hours > 0 else 0.0

    ground_perf = []
    for g in grounds:
        gb = [b for b in valid if b.ground_id == g.id]
        g_hrs = sum((b.end_time - b.start_time).total_seconds() / 3600.0 for b in gb)
        g_util = round((g_hrs / (16.0 * days_count)) * 100, 1) if days_count > 0 else 0.0
        ground_perf.append({
            "ground_id": str(g.id),
            "ground_name": g.name,
            "bookings": len(gb),
            "booking_value": sum(float(b.final_amount) for b in gb),
            "booked_hours": round(g_hrs, 1),
            "utilization_pct": g_util,
        })

    insights = []
    if pending > 0:
        insights.append(f"₹{pending:,.0f} in pending collections can be followed up.")
    if ground_perf:
        top_g = max(ground_perf, key=lambda x: x["booking_value"])
        if top_g["booking_value"] > 0:
            insights.append(f"{top_g['ground_name']} generated the highest booking value (₹{top_g['booking_value']:,.0f}).")

    return {
        "financial": {
            "booking_value": booking_value,
            "amount_collected": collected,
            "pending_payments": pending,
            "expenses": expenses,
            "operating_profit": collected - expenses,
            "cancelled_value": cancelled_value,
        },
        "operational": {
            "total_bookings": len(valid),
            "completed_bookings": sum(1 for b in valid if b.status == "COMPLETED"),
            "cancelled_bookings": len(cancelled),
            "booked_hours": round(booked_hours, 1),
            "available_hours": round(max(0.0, total_avail_hours - booked_hours), 1),
            "utilization_pct": util_pct,
        },
        "ground_performance": ground_perf,
        "insights": insights,
    }


@router.get("/reports/export")
async def export_reports_csv(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    lang: str = Query(default="en"),
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    from fastapi.responses import Response
    today = datetime.now(timezone.utc).date()
    s_date = start_date or today
    e_date = end_date or today
    range_start = datetime.combine(s_date, time.min, tzinfo=timezone.utc)
    range_end = datetime.combine(e_date, time.max, tzinfo=timezone.utc)

    bookings = (
        await db.execute(
            select(Booking).where(
                Booking.tenant_id == ctx.tenant_id,
                Booking.start_time >= range_start,
                Booking.start_time <= range_end,
            )
        )
    ).scalars().all()

    locale = lang.strip().lower()[:2] if lang else "en"
    if locale not in ("en", "mr", "hi"):
        locale = "en"

    headers_map = {
        "en": "Booking ID,Type,Status,Payment Status,Start Time,Amount (INR)",
        "mr": "बुकिंग आयडी,प्रकार,स्थिती,पेमेंट स्थिती,सुरुवातीची वेळ,रक्कम (INR)",
        "hi": "बुकिंग आईडी,प्रकार,स्थिति,भुगतान स्थिति,प्रारंभ समय,राशि (INR)",
    }
    status_labels = {
        "en": {"CONFIRMED": "Confirmed", "PENDING": "Pending", "CANCELLED": "Cancelled", "COMPLETED": "Completed", "CHECKED_IN": "Checked In"},
        "mr": {"CONFIRMED": "निश्चित", "PENDING": "प्रलंबित", "CANCELLED": "रद्द", "COMPLETED": "पूर्ण", "CHECKED_IN": "चेक-इन झाले"},
        "hi": {"CONFIRMED": "पुष्ट", "PENDING": "लंबित", "CANCELLED": "रद्द", "COMPLETED": "पूर्ण", "CHECKED_IN": "चेक-इन"},
    }
    payment_labels = {
        "en": {"PAID": "Paid", "PARTIAL": "Partial", "PENDING": "Pending", "UNPAID": "Unpaid"},
        "mr": {"PAID": "भरलेले", "PARTIAL": "अंशतः भरलेले", "PENDING": "प्रलंबित", "UNPAID": "प्रलंबित"},
        "hi": {"PAID": "भुगतान पूर्ण", "PARTIAL": "आंशिक भुगतान", "PENDING": "लंबित", "UNPAID": "लंबित"},
    }
    type_labels = {
        "en": {"WALKIN": "Walk-in", "QR": "QR", "DIRECT_LINK": "Direct Link", "MEMBERSHIP": "Membership", "EVENT": "Event", "BLOCK": "Blocked"},
        "mr": {"WALKIN": "थेट भेट", "QR": "QR कोड", "DIRECT_LINK": "थेट लिंक", "MEMBERSHIP": "सदस्यत्व", "EVENT": "कार्यक्रम", "BLOCK": "ब्लॉक"},
        "hi": {"WALKIN": "वॉक-इन", "QR": "QR कोड", "DIRECT_LINK": "डायरेक्ट लिंक", "MEMBERSHIP": "सदस्यता", "EVENT": "आयोजन", "BLOCK": "ब्लॉक"},
    }

    lines = [headers_map[locale]]
    for b in bookings:
        b_type = type_labels[locale].get(b.booking_type, b.booking_type)
        b_status = status_labels[locale].get(b.status, b.status)
        p_status = payment_labels[locale].get(b.payment_status, b.payment_status)
        lines.append(f"{b.id},{b_type},{b_status},{p_status},{b.start_time.isoformat()},{float(b.final_amount)}")

    # Prepend UTF-8 BOM so Microsoft Excel renders Marathi & Hindi Devanagari cleanly
    csv_content = "\ufeff" + "\n".join(lines)
    return Response(
        content=csv_content.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="myturf_report_{locale}_{s_date}_{e_date}.csv"'},
    )


def _route_account_status(route_details: dict[str, Any], gateway: RazorpayRouteGateway) -> dict[str, Any]:
    account_status = route_details.get("status", "unknown")
    product = route_details.get("product_config")
    product = product if isinstance(product, dict) else {}
    product_status = product.get("activation_status", "unknown")
    configuration = product.get("active_configuration")
    configuration = configuration if isinstance(configuration, dict) else {}
    accounts = configuration.get("settlement_accounts")
    settlement = accounts[0] if isinstance(accounts, list) and accounts else {}
    settlement = settlement if isinstance(settlement, dict) else {}
    verification = settlement.get("verification_status", "unknown")
    account_details = settlement.get("bank_account")
    account_details = account_details if isinstance(account_details, dict) else {}
    masked_account = account_details.get("account_number", "")
    last4 = masked_account[-4:] if isinstance(masked_account, str) and masked_account else ""
    test_pending_is_ready = gateway.config.RAZORPAY_MODE == "test" and verification == "pending"
    ready = (
        account_status == "created"
        and product_status == "activated"
        and (verification == "verified" or test_pending_is_ready)
    )
    return {
        "payout_status": "READY" if ready else "PENDING",
        "account_status": account_status,
        "product_status": product_status,
        "settlement_status": verification,
        "account_last4": last4,
    }


@router.get("/payments/route/status")
async def get_route_payout_status(
    ctx: CurrentContext = Depends(require_permission("venues.read")),
    db: AsyncSession = Depends(get_db),
    gateway: RazorpayRouteGateway = Depends(get_razorpay_gateway),
):
    from app.models.tenant import Tenant

    tenant = await db.get(Tenant, ctx.tenant_id)
    if not tenant:
        raise NotFoundException("Tenant not found")
    route_details = (tenant.settings or {}).get("razorpay_route")
    route_details = route_details if isinstance(route_details, dict) else {}
    account_id = route_details.get("linked_account_id")
    if account_id and gateway.configured:
        try:
            response = await gateway.fetch_linked_account(account_id)
        except PaymentGatewayError as exc:
            raise TurfOSException(502, str(exc), "payout_status_unavailable") from exc
        route_details = {
            "linked_account_id": account_id,
            **_route_account_status(response, gateway),
        }
        tenant.settings = {**(tenant.settings or {}), "razorpay_route": route_details}

    payout_status = route_details.get("payout_status", "NOT_CONFIGURED")
    return {
        "payout_status": payout_status,
        "account_last4": route_details.get("account_last4", ""),
        "account_status": route_details.get("account_status", "not_configured"),
        "product_status": route_details.get("product_status", "not_configured"),
        "settlement_status": route_details.get("settlement_status", "not_configured"),
        "payments_available": payout_status == "READY" and gateway.ready_for_payments,
    }


@router.post("/payments/route/onboard", status_code=201)
async def onboard_route_payout(
    body: RoutePayoutOnboarding,
    ctx: CurrentContext = Depends(require_permission("settings.write")),
    db: AsyncSession = Depends(get_db),
    gateway: RazorpayRouteGateway = Depends(get_razorpay_gateway),
):
    from app.models.tenant import Tenant

    tenant = await db.get(Tenant, ctx.tenant_id)
    if not tenant:
        raise NotFoundException("Tenant not found")
    route_details = (tenant.settings or {}).get("razorpay_route")
    route_details = route_details if isinstance(route_details, dict) else {}
    if route_details.get("linked_account_id"):
        raise TurfOSException(
            409,
            "A payout account is already connected. Contact support to change it.",
            "payout_account_already_connected",
        )

    linked_account_request: dict[str, Any] = {
        "type": "route",
        "tnc_accepted": True,
        "reference_id": str(tenant.id),
        "legal_business_name": body.legal_business_name,
        "business_type": body.business_type,
        "email": str(body.email),
        "phone": body.phone,
        "settlement_accounts": [
            {
                "method": "bank_account",
                "bank_account": {
                    "account_number": body.account_number.get_secret_value(),
                    "beneficiary_name": body.account_holder_name,
                    "code_type": "ifsc",
                    "code": body.ifsc.get_secret_value(),
                    "currency": "INR",
                    "is_default": True,
                },
            }
        ],
    }
    if body.pan:
        linked_account_request["legal_info"] = {"pan": body.pan.get_secret_value()}
    idempotency_key = str(uuid.uuid5(uuid.NAMESPACE_URL, f"myturf:route-account:{tenant.id}"))
    try:
        response = await gateway.create_linked_account(linked_account_request, idempotency_key)
    except PaymentGatewayNotConfigured as exc:
        raise TurfOSException(503, str(exc), "payment_gateway_not_configured") from exc
    except PaymentGatewayError as exc:
        raise TurfOSException(502, str(exc), "payout_onboarding_failed") from exc

    linked_account_id = response.get("id")
    if not isinstance(linked_account_id, str) or not linked_account_id.startswith("acc_"):
        raise TurfOSException(502, "Razorpay did not return a linked account ID.", "invalid_gateway_response")
    route_details = {
        "linked_account_id": linked_account_id,
        **_route_account_status(response, gateway),
    }
    tenant.settings = {**(tenant.settings or {}), "razorpay_route": route_details}
    await record_audit_log(
        db,
        action="payments.route_payout_onboarded",
        entity_type="tenant",
        entity_id=str(tenant.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        new_value={
            "payout_status": route_details["payout_status"],
            "account_last4": route_details["account_last4"],
        },
    )
    return {
        "payout_status": route_details["payout_status"],
        "account_last4": route_details["account_last4"],
        "account_status": route_details["account_status"],
        "product_status": route_details["product_status"],
        "settlement_status": route_details["settlement_status"],
        "payments_available": route_details["payout_status"] == "READY" and gateway.ready_for_payments,
    }


@router.get("/settings")
async def get_owner_settings(
    ctx: CurrentContext = Depends(require_permission("venues.read")),
    db: AsyncSession = Depends(get_db),
):
    from app.models.tenant import Tenant
    tenant = await db.get(Tenant, ctx.tenant_id)
    if not tenant:
        raise NotFoundException("Tenant not found")
    settings = resolve_owner_settings(tenant)
    settings["localization"]["currency"] = tenant.currency
    route_details = (tenant.settings or {}).get("razorpay_route")
    route_details = route_details if isinstance(route_details, dict) else {}
    settings["payments"].update(
        {
            "payout_status": route_details.get("payout_status", "NOT_CONFIGURED"),
            "account_last4": route_details.get("account_last4", ""),
            "payments_available": (
                route_details.get("payout_status") == "READY"
                and get_razorpay_gateway().ready_for_payments
            ),
        }
    )
    return settings


@router.put("/settings")
async def update_owner_settings(
    body: TenantSettingsUpdate,
    ctx: CurrentContext = Depends(require_permission("settings.write")),
    db: AsyncSession = Depends(get_db),
):
    from app.models.tenant import Tenant
    tenant = await db.get(Tenant, ctx.tenant_id)
    if not tenant:
        raise NotFoundException("Tenant not found")

    new_settings = dict(tenant.settings or {})
    previous_value: dict[str, Any]
    new_value: dict[str, Any]
    if body.section == "profile":
        profile_schema = SETTINGS_SCHEMAS["profile"]
        previous_value = profile_schema.model_validate(
            {
                "display_name": new_settings.get("display_name") or tenant.name,
                "tagline": new_settings.get("tagline", ""),
                "logo_url": new_settings.get("logo_url", ""),
                "primary_brand_color": new_settings.get("primary_brand_color", "#18330C"),
                "contact_phone": new_settings.get("contact_phone", ""),
            }
        ).model_dump()
        profile = profile_schema.model_validate({**previous_value, **body.data}).model_dump()
        new_settings.update(profile)
        new_value = profile
    elif body.section == "localization":
        previous_value = {
            "default_language": tenant.default_language,
            "timezone": tenant.timezone,
        }
        localization = SETTINGS_SCHEMAS["localization"].model_validate(
            {
                "default_language": tenant.default_language,
                "timezone": tenant.timezone,
                **body.data,
            }
        ).model_dump()
        tenant.default_language = localization["default_language"]
        tenant.timezone = localization["timezone"]
        new_value = {key: localization[key] for key in body.data}
    else:
        current_section = dict(new_settings.get(body.section) or {})
        section_schema = SETTINGS_SCHEMAS[body.section]
        previous_value = section_schema.model_validate(current_section).model_dump()
        updated_section = section_schema.model_validate(
            {**previous_value, **body.data}
        ).model_dump()
        new_settings[body.section] = updated_section
        new_value = updated_section

    tenant.settings = new_settings
    await record_audit_log(
        db,
        action=f"settings.{body.section}_updated",
        entity_type="tenant",
        entity_id=str(tenant.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        previous_value=previous_value,
        new_value=new_value,
    )
    return await get_owner_settings(ctx=ctx, db=db)


class MembershipPlanCreate(BaseModel):
    name: str
    ground_id: uuid.UUID
    duration_months: int = 3
    weekdays: list[int] = [5]  # 0=Mon .. 6=Sun
    start_time: time
    end_time: time
    price: float


class MembershipAssignRequest(BaseModel):
    plan_id: uuid.UUID
    customer_name: str
    customer_phone: str
    start_date: date


@router.get("/memberships/overview")
async def memberships_overview(
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    plans = (await db.execute(select(MembershipPlan).where(MembershipPlan.tenant_id == ctx.tenant_id, MembershipPlan.is_active.is_(True)))).scalars().all()
    members = (await db.execute(select(Membership).where(Membership.tenant_id == ctx.tenant_id).order_by(Membership.created_at.desc()))).scalars().all()
    customers = (await db.execute(select(Customer).where(Customer.tenant_id == ctx.tenant_id))).scalars().all()
    cust_map = {c.id: c for c in customers}
    plan_map = {p.id: p for p in plans}

    today = datetime.now(timezone.utc).date()
    active_members = [m for m in members if m.status == "ACTIVE"]
    renewals_due = [m for m in active_members if (m.end_date - today).days <= 7]
    total_collections = sum(float(plan_map[m.plan_id].price) for m in members if m.plan_id in plan_map)

    return {
        "summary": {
            "active_memberships": len(active_members),
            "total_plans": len(plans),
            "total_collections": total_collections,
            "renewals_due": len(renewals_due),
        },
        "plans": [
            {
                "id": str(p.id),
                "name": p.name,
                "ground_id": str(p.ground_id),
                "duration_months": p.duration_months,
                "weekdays": p.weekdays,
                "start_time": p.start_time.strftime("%H:%M"),
                "end_time": p.end_time.strftime("%H:%M"),
                "price": float(p.price),
            }
            for p in plans
        ],
        "members": [
            {
                "id": str(m.id),
                "customer_name": cust_map[m.customer_id].name if m.customer_id in cust_map else "Member",
                "customer_phone": cust_map[m.customer_id].phone if m.customer_id in cust_map else "",
                "plan_name": plan_map[m.plan_id].name if m.plan_id in plan_map else "Plan",
                "start_date": m.start_date.isoformat(),
                "end_date": m.end_date.isoformat(),
                "status": m.status,
            }
            for m in members
        ],
    }


@router.post("/memberships/plans", status_code=201)
async def create_membership_plan(
    body: MembershipPlanCreate,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    plan = MembershipPlan(tenant_id=ctx.tenant_id, **body.model_dump())
    db.add(plan)
    await db.flush()
    return {"id": str(plan.id), "name": plan.name, "price": float(plan.price)}


@router.post("/memberships/assign", status_code=201)
async def assign_membership(
    body: MembershipAssignRequest,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    plan = await db.get(MembershipPlan, body.plan_id)
    if not plan or plan.tenant_id != ctx.tenant_id:
        raise NotFoundException("Membership plan not found")

    ground = await db.get(Ground, plan.ground_id)
    if not ground:
        raise NotFoundException("Ground not found")

    cust = (
        await db.execute(select(Customer).where(Customer.tenant_id == ctx.tenant_id, Customer.phone == body.customer_phone))
    ).scalar_one_or_none()
    if not cust:
        cust = Customer(tenant_id=ctx.tenant_id, name=body.customer_name, phone=body.customer_phone)
        db.add(cust)
        await db.flush()

    end_date = body.start_date + timedelta(days=30 * plan.duration_months)
    membership = Membership(
        tenant_id=ctx.tenant_id,
        plan_id=plan.id,
        customer_id=cust.id,
        start_date=body.start_date,
        end_date=end_date,
        status="ACTIVE",
    )
    db.add(membership)
    await db.flush()

    # Generate recurring MEMBERSHIP bookings for matching weekdays
    cur = body.start_date
    created_bookings = 0
    while cur <= end_date:
        if cur.weekday() in (plan.weekdays or []):
            s_dt = datetime.combine(cur, plan.start_time, tzinfo=timezone.utc)
            e_dt = datetime.combine(cur, plan.end_time, tzinfo=timezone.utc)
            await create_booking_with_conflict_check(
                db,
                tenant_id=ctx.tenant_id,
                venue_id=ground.venue_id,
                ground_id=ground.id,
                part_ids=[],
                customer_id=cust.id,
                sport_id=None,
                start_time=s_dt,
                end_time=e_dt,
                booking_type="MEMBERSHIP",
                notes=f"Membership: {plan.name}",
                created_by_user_id=ctx.user.id,
            )
            created_bookings += 1
        cur += timedelta(days=1)

    await record_audit_log(
        db,
        action="membership.assigned",
        entity_type="membership",
        entity_id=str(membership.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        new_value={"plan": plan.name, "sessions_created": created_bookings},
    )
    return {"id": str(membership.id), "sessions_created": created_bookings, "end_date": end_date.isoformat()}


@router.post("/payments", status_code=201)
async def record_payment(
    body: PaymentCreate,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    booking = await db.get(Booking, body.booking_id)
    if not booking or booking.tenant_id != ctx.tenant_id:
        raise NotFoundException("Booking not found")

    payment = BookingPayment(
        tenant_id=ctx.tenant_id,
        booking_id=booking.id,
        amount=body.amount,
        method=body.method,
        status="PAID",
        reference=body.reference,
        recorded_by_user_id=ctx.user.id,
    )
    db.add(payment)
    await db.flush()

    total_paid = await db.scalar(
        select(func.coalesce(func.sum(BookingPayment.amount), 0)).where(
            BookingPayment.booking_id == booking.id, BookingPayment.status == "PAID"
        )
    ) or 0
    if float(total_paid) >= float(booking.final_amount):
        booking.payment_status = "PAID"
    elif float(total_paid) > 0:
        booking.payment_status = "PARTIALLY_PAID"

    return {"id": str(payment.id), "booking_payment_status": booking.payment_status}


@router.get("/dashboard/command-center")
async def owner_command_center(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    venue_id: uuid.UUID | None = Query(default=None),
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    """Aggregated Owner Dashboard 2.0 Command Center endpoint."""
    now = datetime.now(timezone.utc)
    today = now.date()
    s_date = start_date or today
    e_date = end_date or today
    range_start = datetime.combine(s_date, time.min, tzinfo=timezone.utc)
    range_end = datetime.combine(e_date, time.max, tzinfo=timezone.utc)

    # Venues & Grounds
    venues = (await db.execute(select(Venue).where(Venue.tenant_id == ctx.tenant_id, Venue.is_active.is_(True)))).scalars().all()
    g_stmt = select(Ground).where(Ground.tenant_id == ctx.tenant_id, Ground.is_active.is_(True))
    if venue_id:
        g_stmt = g_stmt.where(Ground.venue_id == venue_id)
    grounds = (await db.execute(g_stmt)).scalars().all()

    # Bookings in range
    b_stmt = select(Booking).where(
        Booking.tenant_id == ctx.tenant_id,
        Booking.start_time >= range_start,
        Booking.start_time <= range_end,
    )
    if venue_id:
        b_stmt = b_stmt.where(Booking.venue_id == venue_id)
    bookings = (await db.execute(b_stmt)).scalars().all()

    valid_bookings = [b for b in bookings if b.status != "CANCELLED" and b.booking_type != "BLOCK"]
    gross_value = sum(float(b.final_amount) for b in valid_bookings)
    confirmed_count = sum(1 for b in bookings if b.status in ("CONFIRMED", "CHECKED_IN", "COMPLETED"))
    cancelled_count = sum(1 for b in bookings if b.status == "CANCELLED")
    active_customers = len({b.customer_id for b in valid_bookings if b.customer_id})

    # Payments in range
    p_stmt = select(BookingPayment).where(
        BookingPayment.tenant_id == ctx.tenant_id,
        BookingPayment.status == "PAID",
        BookingPayment.created_at >= range_start,
        BookingPayment.created_at <= range_end,
    )
    payments = (await db.execute(p_stmt)).scalars().all()
    cash_collected = sum(float(p.amount) for p in payments if p.method == "CASH")
    online_collected = sum(float(p.amount) for p in payments if p.method != "CASH")
    amount_collected = cash_collected + online_collected

    pending_bookings = [b for b in valid_bookings if b.payment_status != "PAID"]
    pending_amount = max(0.0, gross_value - amount_collected)

    # Utilization (assume 16 bookable hours/day per ground)
    days_count = max(1, (e_date - s_date).days + 1)
    total_bookable_hours = len(grounds) * 16.0 * days_count
    occupied_hours = sum((b.end_time - b.start_time).total_seconds() / 3600.0 for b in valid_bookings)
    utilization_pct = round((occupied_hours / total_bookable_hours) * 100, 1) if total_bookable_hours > 0 else 0.0

    # Today's Ground Operations
    operations = []
    ground_perf = []
    for g in grounds:
        g_bookings = [b for b in valid_bookings if b.ground_id == g.id]
        g_status = "Available"
        for b in g_bookings:
            bs = b.start_time.replace(tzinfo=timezone.utc) if b.start_time.tzinfo is None else b.start_time
            be = b.end_time.replace(tzinfo=timezone.utc) if b.end_time.tzinfo is None else b.end_time
            if bs <= now <= be:
                g_status = "Occupied"
                break
            elif bs > now:
                g_status = "Upcoming"
        operations.append({
            "ground_id": str(g.id),
            "ground_name": g.name,
            "status": g_status,
            "bookings_count": len(g_bookings),
        })
        g_gross = sum(float(b.final_amount) for b in g_bookings)
        g_hours = sum((b.end_time - b.start_time).total_seconds() / 3600.0 for b in g_bookings)
        g_util = round((g_hours / (16.0 * days_count)) * 100, 1) if days_count > 0 else 0.0
        ground_perf.append({
            "ground_id": str(g.id),
            "ground_name": g.name,
            "bookings": len(g_bookings),
            "gross_value": g_gross,
            "utilization_pct": g_util,
        })

    # Action Center
    action_center = []
    if pending_amount > 0:
        action_center.append({
            "type": "pending_payment",
            "priority": "high",
            "title": f"₹{pending_amount:,.0f} pending from {len(pending_bookings)} bookings",
            "action_url": "/owner/finance",
        })

    # Recent Activity
    logs = (
        await db.execute(
            select(AuditLog)
            .where(AuditLog.tenant_id == ctx.tenant_id)
            .order_by(AuditLog.created_at.desc())
            .limit(8)
        )
    ).scalars().all()

    return {
        "venues": [{"id": str(v.id), "name": v.name} for v in venues],
        "summary": {
            "gross_booking_value": gross_value,
            "amount_collected": amount_collected,
            "cash_collected": cash_collected,
            "online_collected": online_collected,
            "pending_collection": pending_amount,
            "pending_bookings_count": len(pending_bookings),
            "total_bookings": len(bookings),
            "confirmed_bookings": confirmed_count,
            "cancelled_bookings": cancelled_count,
            "utilization_pct": utilization_pct,
            "active_customers": active_customers,
        },
        "operations": operations,
        "action_center": action_center,
        "ground_performance": ground_perf,
        "recent_activity": [
            {"id": str(l.id), "action": l.action, "entity_type": l.entity_type, "created_at": l.created_at.isoformat()}
            for l in logs
        ],
    }


class RescheduleRequest(BaseModel):
    start_time: datetime
    end_time: datetime
    ground_id: uuid.UUID | None = None


class BlockSlotRequest(BaseModel):
    venue_id: uuid.UUID
    ground_id: uuid.UUID
    part_ids: list[uuid.UUID] = []
    start_time: datetime
    end_time: datetime
    reason: str = "Maintenance"


@router.get("/calendar/events")
async def calendar_events(
    start_date: date = Query(...),
    end_date: date = Query(...),
    venue_id: uuid.UUID | None = Query(default=None),
    ground_id: uuid.UUID | None = Query(default=None),
    status: str | None = Query(default=None),
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    range_start = datetime.combine(start_date, time.min, tzinfo=timezone.utc)
    range_end = datetime.combine(end_date, time.max, tzinfo=timezone.utc)

    stmt = select(Booking).where(
        Booking.tenant_id == ctx.tenant_id,
        Booking.start_time >= range_start,
        Booking.start_time <= range_end,
    )
    if venue_id:
        stmt = stmt.where(Booking.venue_id == venue_id)
    if ground_id:
        stmt = stmt.where(Booking.ground_id == ground_id)
    if status:
        stmt = stmt.where(Booking.status == status)

    bookings = (await db.execute(stmt.order_by(Booking.start_time.asc()))).scalars().all()
    return [
        {
            "id": str(b.id),
            "venue_id": str(b.venue_id),
            "ground_id": str(b.ground_id),
            "booking_type": b.booking_type,
            "status": b.status,
            "payment_status": b.payment_status,
            "start_time": b.start_time.isoformat(),
            "end_time": b.end_time.isoformat(),
            "final_amount": float(b.final_amount),
            "notes": b.notes,
        }
        for b in bookings
    ]


@router.post("/calendar/bookings/{booking_id}/reschedule")
async def reschedule_booking(
    booking_id: uuid.UUID,
    body: RescheduleRequest,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    booking = await db.get(Booking, booking_id)
    if not booking or booking.tenant_id != ctx.tenant_id:
        raise NotFoundException("Booking not found")
    if body.end_time <= body.start_time:
        raise TurfOSException(400, "End time must be after start time", "invalid_time_range")

    target_ground_id = body.ground_id or booking.ground_id
    parts = (await db.execute(select(BookingPart).where(BookingPart.booking_id == booking.id))).scalars().all()
    part_ids = [p.ground_part_id for p in parts]

    # Check conflicts excluding this booking
    from sqlalchemy import and_
    conflict = (
        await db.execute(
            select(BookingPart).where(
                BookingPart.tenant_id == ctx.tenant_id,
                BookingPart.booking_id != booking.id,
                BookingPart.ground_part_id.in_(part_ids),
                BookingPart.is_active.is_(True),
                and_(BookingPart.start_time < body.end_time, BookingPart.end_time > body.start_time),
            )
        )
    ).scalars().first()
    if conflict:
        raise TurfOSException(409, "Destination slot is unavailable due to a conflict.", "slot_conflict")

    booking.ground_id = target_ground_id
    booking.start_time = body.start_time
    booking.end_time = body.end_time
    for p in parts:
        p.start_time = body.start_time
        p.end_time = body.end_time

    await record_audit_log(
        db,
        action="booking.rescheduled",
        entity_type="booking",
        entity_id=str(booking.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        new_value={"start_time": body.start_time.isoformat(), "end_time": body.end_time.isoformat()},
    )
    return {"id": str(booking.id), "start_time": booking.start_time.isoformat(), "end_time": booking.end_time.isoformat()}


@router.post("/calendar/blocks", status_code=201)
async def block_calendar_slot(
    body: BlockSlotRequest,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    booking = await create_booking_with_conflict_check(
        db,
        tenant_id=ctx.tenant_id,
        venue_id=body.venue_id,
        ground_id=body.ground_id,
        part_ids=body.part_ids,
        customer_id=None,
        sport_id=None,
        start_time=body.start_time,
        end_time=body.end_time,
        booking_type="BLOCK",
        notes=body.reason,
        created_by_user_id=ctx.user.id,
    )
    await record_audit_log(
        db,
        action="slot.blocked",
        entity_type="booking",
        entity_id=str(booking.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        reason=body.reason,
    )
    return {"id": str(booking.id), "status": booking.status, "booking_type": booking.booking_type}


@router.get("/calendar/intelligence")
async def calendar_intelligence(
    target_date: date = Query(...),
    venue_id: uuid.UUID | None = Query(default=None),
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    """Daily Business Snapshot + Smart Empty Slot Recovery for the selected date."""
    range_start = datetime.combine(target_date, time.min, tzinfo=timezone.utc)
    range_end = datetime.combine(target_date, time.max, tzinfo=timezone.utc)

    g_stmt = select(Ground).where(Ground.tenant_id == ctx.tenant_id, Ground.is_active.is_(True))
    if venue_id:
        g_stmt = g_stmt.where(Ground.venue_id == venue_id)
    grounds = (await db.execute(g_stmt)).scalars().all()

    b_stmt = select(Booking).where(
        Booking.tenant_id == ctx.tenant_id,
        Booking.start_time >= range_start,
        Booking.start_time <= range_end,
    )
    if venue_id:
        b_stmt = b_stmt.where(Booking.venue_id == venue_id)
    bookings = (await db.execute(b_stmt)).scalars().all()

    valid = [b for b in bookings if b.status != "CANCELLED" and b.booking_type != "BLOCK"]
    cancelled_count = sum(1 for b in bookings if b.status == "CANCELLED")
    expected_revenue = sum(float(b.final_amount) for b in valid)

    booking_ids = [b.id for b in valid]
    collected = 0.0
    if booking_ids:
        collected = float(
            await db.scalar(
                select(func.coalesce(func.sum(BookingPayment.amount), 0)).where(
                    BookingPayment.booking_id.in_(booking_ids),
                    BookingPayment.status == "PAID",
                )
            )
            or 0
        )
    pending = max(0.0, expected_revenue - collected)

    occupied_hours = sum((b.end_time - b.start_time).total_seconds() / 3600.0 for b in valid)
    total_bookable_hours = len(grounds) * 16.0  # 06:00 - 22:00
    available_hours = max(0.0, total_bookable_hours - occupied_hours)
    utilization_pct = round((occupied_hours / total_bookable_hours) * 100, 1) if total_bookable_hours > 0 else 0.0

    # Smart Empty Slot Recovery (peak hours 17:00 - 21:00)
    opportunities = []
    for g in grounds:
        rule = (
            await db.execute(
                select(PricingRule).where(
                    PricingRule.tenant_id == ctx.tenant_id,
                    PricingRule.ground_id == g.id,
                    PricingRule.is_active.is_(True),
                )
            )
        ).scalars().first()
        if rule and rule.price_mode == "DAILY":
            continue
        rate = float(rule.hourly_rate) * max(1, g.parts_count) if rule else 0.0
        for hr in [17, 18, 19, 20]:
            slot_start = datetime.combine(target_date, time(hr, 0), tzinfo=timezone.utc)
            slot_end = slot_start + timedelta(hours=1)
            is_taken = any(
                b.ground_id == g.id
                and b.status != "CANCELLED"
                and (b.start_time.replace(tzinfo=timezone.utc) if b.start_time.tzinfo is None else b.start_time) < slot_end
                and (b.end_time.replace(tzinfo=timezone.utc) if b.end_time.tzinfo is None else b.end_time) > slot_start
                for b in bookings
            )
            if not is_taken:
                opportunities.append({
                    "ground_id": str(g.id),
                    "ground_name": g.name,
                    "hour": f"{hr:02d}:00",
                    "classification": "Peak Hour",
                    "potential_revenue": rate,
                })

    return {
        "snapshot": {
            "total_bookings": len(valid),
            "cancelled_bookings": cancelled_count,
            "expected_revenue": expected_revenue,
            "amount_collected": collected,
            "pending_collection": pending,
            "occupied_hours": round(occupied_hours, 1),
            "available_hours": round(available_hours, 1),
            "utilization_pct": utilization_pct,
        },
        "empty_slot_opportunities": opportunities[:6],
    }


@router.post("/bookings/{booking_id}/check-in")
async def check_in_booking(
    booking_id: uuid.UUID,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    booking = await db.get(Booking, booking_id)
    if not booking or booking.tenant_id != ctx.tenant_id:
        raise NotFoundException("Booking not found")
    if booking.status == "CANCELLED":
        raise TurfOSException(400, "Cannot check in a cancelled booking", "invalid_status")
    booking.status = "CHECKED_IN"
    await record_audit_log(
        db,
        action="booking.checked_in",
        entity_type="booking",
        entity_id=str(booking.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
    )
    return {"id": str(booking.id), "status": booking.status}



@router.post("/bookings/{booking_id}/complete")
async def complete_booking(
    booking_id: uuid.UUID,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    booking = await db.get(Booking, booking_id)
    if not booking or booking.tenant_id != ctx.tenant_id:
        raise NotFoundException("Booking not found")
    if booking.status == "CANCELLED":
        raise TurfOSException(400, "Cannot complete a cancelled booking", "invalid_status")
    booking.status = "COMPLETED"
    await record_audit_log(
        db,
        action="booking.completed",
        entity_type="booking",
        entity_id=str(booking.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
    )
    return {"id": str(booking.id), "status": booking.status}


class OrganizationCreate(BaseModel):
    name: str
    org_type: str = "Corporate"
    contact_person: str
    phone: str
    email: str | None = None
    gstin: str | None = None


class EnquiryCreate(BaseModel):
    organization_id: uuid.UUID | None = None
    title: str
    event_type: str = "Corporate Tournament"
    contact_name: str
    contact_phone: str
    preferred_date: date
    expected_participants: int | None = None
    estimated_budget: float | None = None
    source: str = "Phone Call"


class EventBookRequest(BaseModel):
    organization_id: uuid.UUID | None = None
    name: str
    event_type: str = "Corporate Tournament"
    ground_ids: list[uuid.UUID]
    start_date: date
    end_date: date
    daily_start_time: time
    daily_end_time: time
    quoted_amount: float = 0.0
    amount_collected: float = 0.0


@router.get("/events/overview")
async def events_overview(
    ctx: CurrentContext = Depends(require_permission("bookings.read")),
    db: AsyncSession = Depends(get_db),
):
    orgs = (await db.execute(select(Organization).where(Organization.tenant_id == ctx.tenant_id, Organization.is_active.is_(True)))).scalars().all()
    enquiries = (await db.execute(select(EventEnquiry).where(EventEnquiry.tenant_id == ctx.tenant_id).order_by(EventEnquiry.created_at.desc()))).scalars().all()
    events = (await db.execute(select(EventBooking).where(EventBooking.tenant_id == ctx.tenant_id).order_by(EventBooking.start_date.desc()))).scalars().all()

    org_map = {o.id: o.name for o in orgs}
    confirmed_events = [e for e in events if e.status in ("CONFIRMED", "COMPLETED")]

    return {
        "summary": {
            "total_enquiries": len(enquiries),
            "confirmed_events": len(confirmed_events),
            "total_organizations": len(orgs),
            "event_revenue": sum(float(e.amount_collected) for e in confirmed_events),
        },
        "organizations": [
            {
                "id": str(o.id),
                "name": o.name,
                "org_type": o.org_type,
                "contact_person": o.contact_person,
                "phone": o.phone,
                "gstin": o.gstin,
            }
            for o in orgs
        ],
        "enquiries": [
            {
                "id": str(eq.id),
                "title": eq.title,
                "event_type": eq.event_type,
                "contact_name": eq.contact_name,
                "contact_phone": eq.contact_phone,
                "preferred_date": eq.preferred_date.isoformat(),
                "estimated_budget": float(eq.estimated_budget) if eq.estimated_budget else 0.0,
                "status": eq.status,
            }
            for eq in enquiries
        ],
        "events": [
            {
                "id": str(ev.id),
                "name": ev.name,
                "event_type": ev.event_type,
                "organization_name": org_map.get(ev.organization_id, "Direct") if ev.organization_id else "Direct",
                "start_date": ev.start_date.isoformat(),
                "end_date": ev.end_date.isoformat(),
                "daily_start_time": ev.daily_start_time.strftime("%H:%M"),
                "daily_end_time": ev.daily_end_time.strftime("%H:%M"),
                "grounds_count": len(ev.ground_ids or []),
                "quoted_amount": float(ev.quoted_amount),
                "amount_collected": float(ev.amount_collected),
                "status": ev.status,
            }
            for ev in events
        ],
    }


@router.post("/events/organizations", status_code=201)
async def create_organization(
    body: OrganizationCreate,
    ctx: CurrentContext = Depends(require_permission("customers.write")),
    db: AsyncSession = Depends(get_db),
):
    existing = (
        await db.execute(select(Organization).where(Organization.tenant_id == ctx.tenant_id, Organization.name == body.name))
    ).scalar_one_or_none()
    if existing:
        return {"id": str(existing.id), "name": existing.name, "reused": True}
    org = Organization(tenant_id=ctx.tenant_id, **body.model_dump())
    db.add(org)
    await db.flush()
    return {"id": str(org.id), "name": org.name, "reused": False}


@router.post("/events/enquiries", status_code=201)
async def create_enquiry(
    body: EnquiryCreate,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    eq = EventEnquiry(tenant_id=ctx.tenant_id, **body.model_dump())
    db.add(eq)
    await db.flush()
    return {"id": str(eq.id), "title": eq.title, "status": eq.status}


@router.post("/events/book", status_code=201)
async def book_multi_ground_event(
    body: EventBookRequest,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    """Atomically reserve multiple grounds across multiple dates for an Event/Tournament."""
    if not body.ground_ids:
        raise TurfOSException(400, "Select at least one ground", "no_grounds")
    if body.end_date < body.start_date:
        raise TurfOSException(400, "End date must be on or after start date", "invalid_date_range")

    ev = EventBooking(
        tenant_id=ctx.tenant_id,
        organization_id=body.organization_id,
        name=body.name,
        event_type=body.event_type,
        start_date=body.start_date,
        end_date=body.end_date,
        daily_start_time=body.daily_start_time,
        daily_end_time=body.daily_end_time,
        ground_ids=[str(g) for g in body.ground_ids],
        quoted_amount=body.quoted_amount,
        amount_collected=body.amount_collected,
        status="CONFIRMED",
    )
    db.add(ev)
    await db.flush()

    reservations_created = 0
    for gid in body.ground_ids:
        ground = await db.get(Ground, gid)
        if not ground or ground.tenant_id != ctx.tenant_id:
            raise NotFoundException("Ground not found")
        cur = body.start_date
        while cur <= body.end_date:
            s_dt = datetime.combine(cur, body.daily_start_time, tzinfo=timezone.utc)
            e_dt = datetime.combine(cur, body.daily_end_time, tzinfo=timezone.utc)
            await create_booking_with_conflict_check(
                db,
                tenant_id=ctx.tenant_id,
                venue_id=ground.venue_id,
                ground_id=ground.id,
                part_ids=[],
                customer_id=None,
                sport_id=None,
                start_time=s_dt,
                end_time=e_dt,
                booking_type="TOURNAMENT",
                notes=f"Event: {body.name}",
                created_by_user_id=ctx.user.id,
            )
            reservations_created += 1
            cur += timedelta(days=1)

    await record_audit_log(
        db,
        action="event.booked",
        entity_type="event_booking",
        entity_id=str(ev.id),
        tenant_id=ctx.tenant_id,
        actor_user_id=ctx.user.id,
        new_value={"name": ev.name, "reservations": reservations_created, "quoted_amount": body.quoted_amount},
    )
    return {"id": str(ev.id), "reservations_created": reservations_created, "status": ev.status}

