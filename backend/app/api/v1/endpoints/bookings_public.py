from datetime import date, datetime, time, timedelta, timezone
import hashlib
import hmac
import json
import uuid
from pydantic import BaseModel
from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.deps import CurrentContext, require_permission
from app.core.exceptions import NotFoundException, TurfOSException
from app.models.bookings import Booking, BookingPart, BookingPayment, Customer, PricingRule
from app.models.operations import Ground, GroundPart, Venue
from app.models.phase4 import BookingQRCode, Tournament, WebhookEvent
from app.models.tenant import Tenant
from app.services.booking_service import create_booking_with_conflict_check

router = APIRouter(tags=["Public Booking & Payments"])
settings = get_settings()


class QuoteRequest(BaseModel):
    tenant_id: uuid.UUID
    ground_id: uuid.UUID
    part_ids: list[uuid.UUID] = []
    start_time: datetime
    end_time: datetime


class HoldRequest(QuoteRequest):
    venue_id: uuid.UUID
    customer_id: uuid.UUID | None = None
    sport_id: uuid.UUID | None = None


class TournamentCreate(BaseModel):
    name: str
    venue_id: uuid.UUID
    ground_id: uuid.UUID
    start_date: date
    end_date: date
    daily_start_time: time
    daily_end_time: time
    description: str | None = None


@router.get("/public/tenants/{slug}")
async def get_public_tenant(slug: str, db: AsyncSession = Depends(get_db)):
    tenant = (await db.execute(select(Tenant).where(Tenant.slug == slug, Tenant.is_active.is_(True)))).scalar_one_or_none()
    if not tenant:
        raise NotFoundException("Turf business not found")

    venues = (await db.execute(select(Venue).where(Venue.tenant_id == tenant.id, Venue.is_active.is_(True)))).scalars().all()
    grounds = (await db.execute(select(Ground).where(Ground.tenant_id == tenant.id, Ground.is_active.is_(True)))).scalars().all()
    s = tenant.settings or {}
    return {
        "tenant": {
            "id": str(tenant.id),
            "name": s.get("display_name") or tenant.name,
            "tagline": s.get("tagline") or "",
            "logo_url": s.get("logo_url") or "",
            "slug": tenant.slug,
            "currency": tenant.currency,
            "timezone": tenant.timezone,
        },
        "venues": [{"id": str(v.id), "name": v.name, "city": v.city} for v in venues],
        "grounds": [{"id": str(g.id), "venue_id": str(g.venue_id), "name": g.name, "parts_count": g.parts_count} for g in grounds],
    }


@router.get("/availability")
async def check_availability(
    tenant_id: uuid.UUID,
    ground_id: uuid.UUID,
    target_date: date = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Return hourly slots (06:00-22:00) with real DB availability."""
    now = datetime.now(timezone.utc)
    day_start = datetime.combine(target_date, time(6, 0), tzinfo=timezone.utc)
    day_end = datetime.combine(target_date, time(22, 0), tzinfo=timezone.utc)

    active_parts = (
        await db.execute(
            select(BookingPart, Booking.status, Booking.hold_expires_at)
            .join(Booking, Booking.id == BookingPart.booking_id)
            .where(
                BookingPart.tenant_id == tenant_id,
                Booking.ground_id == ground_id,
                BookingPart.is_active.is_(True),
                BookingPart.start_time < day_end,
                BookingPart.end_time > day_start,
            )
        )
    ).all()

    slots = []
    cur = day_start
    while cur < day_end:
        nxt = cur + timedelta(hours=1)
        status = "AVAILABLE"
        for bp, b_status, hold_exp in active_parts:
            if bp.start_time < nxt and bp.end_time > cur:
                if b_status == "PENDING" and hold_exp and hold_exp < now:
                    continue  # Expired hold does not block
                status = "PAYMENT_PENDING" if b_status == "PENDING" else "RESERVED"
                break
        slots.append({"start_time": cur.isoformat(), "end_time": nxt.isoformat(), "status": status})
        cur = nxt

    return {"ground_id": str(ground_id), "date": target_date.isoformat(), "slots": slots}


@router.post("/bookings/quote")
async def get_booking_quote(body: QuoteRequest, db: AsyncSession = Depends(get_db)):
    if body.end_time <= body.start_time:
        raise TurfOSException(400, "Invalid time range", "invalid_time_range")

    part_count = len(body.part_ids)
    if part_count == 0:
        parts = (
            await db.execute(
                select(GroundPart.id).where(
                    GroundPart.tenant_id == body.tenant_id,
                    GroundPart.ground_id == body.ground_id,
                    GroundPart.is_active.is_(True),
                )
            )
        ).scalars().all()
        part_count = len(parts)

    rule = (
        await db.execute(
            select(PricingRule).where(
                PricingRule.tenant_id == body.tenant_id,
                PricingRule.ground_id == body.ground_id,
                PricingRule.is_active.is_(True),
            )
        )
    ).scalars().first()
    hourly_rate = float(rule.hourly_rate) if rule else 0.0
    hours = (body.end_time - body.start_time).total_seconds() / 3600.0
    total = round(hourly_rate * max(1, part_count) * hours, 2)
    return {"hourly_rate": hourly_rate, "parts": part_count, "hours": hours, "total_amount": total, "currency": "INR"}


@router.post("/bookings/hold", status_code=201)
async def create_booking_hold(body: HoldRequest, db: AsyncSession = Depends(get_db)):
    """Create a 10-minute temporary booking hold."""
    booking = await create_booking_with_conflict_check(
        db,
        tenant_id=body.tenant_id,
        venue_id=body.venue_id,
        ground_id=body.ground_id,
        part_ids=body.part_ids,
        customer_id=body.customer_id,
        sport_id=body.sport_id,
        start_time=body.start_time,
        end_time=body.end_time,
        booking_type="ONLINE",
    )
    booking.status = "PENDING"
    booking.hold_expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    await db.flush()
    return {
        "booking_id": str(booking.id),
        "status": booking.status,
        "hold_expires_at": booking.hold_expires_at.isoformat(),
        "final_amount": float(booking.final_amount),
    }


@router.post("/payments/webhooks/razorpay")
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
):
    raw_body = await request.body()
    expected_sig = hmac.new(settings.SECRET_KEY.encode(), raw_body, hashlib.sha256).hexdigest()
    if not x_razorpay_signature or not hmac.compare_digest(expected_sig, x_razorpay_signature):
        raise TurfOSException(400, "Invalid webhook signature", "invalid_signature")

    payload = json.loads(raw_body.decode("utf-8"))
    event_id = payload.get("event_id")
    if not event_id:
        raise TurfOSException(400, "Missing event_id", "missing_event_id")

    existing = (await db.execute(select(WebhookEvent).where(WebhookEvent.event_id == event_id))).scalar_one_or_none()
    if existing:
        return {"status": "duplicate_ignored", "event_id": event_id}

    db.add(WebhookEvent(event_id=event_id, event_type=payload.get("event", "payment.captured"), payload=payload))

    booking_id_str = payload.get("booking_id")
    if booking_id_str:
        booking = await db.get(Booking, uuid.UUID(booking_id_str))
        if booking:
            now = datetime.now(timezone.utc)
            hold_exp = (
                booking.hold_expires_at.replace(tzinfo=timezone.utc)
                if booking.hold_expires_at and booking.hold_expires_at.tzinfo is None
                else booking.hold_expires_at
            )
            if booking.status == "PENDING" and hold_exp and hold_exp < now:
                # Late payment after hold expiry: check if slot is still free
                parts = (await db.execute(select(BookingPart).where(BookingPart.booking_id == booking.id))).scalars().all()
                part_ids = [p.ground_part_id for p in parts]
                conflict = (
                    await db.execute(
                        select(BookingPart).where(
                            BookingPart.booking_id != booking.id,
                            BookingPart.ground_part_id.in_(part_ids),
                            BookingPart.is_active.is_(True),
                            and_(BookingPart.start_time < booking.end_time, BookingPart.end_time > booking.start_time),
                        )
                    )
                ).scalars().first()
                if conflict:
                    booking.status = "EXPIRED"
                    booking.payment_status = "REFUND_PENDING"
                    for p in parts:
                        p.is_active = False
                    return {"status": "late_payment_refund_initiated", "booking_id": str(booking.id)}

            booking.status = "CONFIRMED"
            booking.payment_status = "PAID"
            db.add(
                BookingPayment(
                    tenant_id=booking.tenant_id,
                    booking_id=booking.id,
                    amount=float(booking.final_amount),
                    method="ONLINE",
                    status="PAID",
                    reference=event_id,
                )
            )

    await db.flush()
    return {"status": "processed", "event_id": event_id}


@router.post("/owner/tournaments", status_code=201)
async def create_tournament_draft(
    body: TournamentCreate,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    t = Tournament(tenant_id=ctx.tenant_id, **body.model_dump(), status="DRAFT")
    db.add(t)
    await db.flush()
    return {"id": str(t.id), "status": t.status}


@router.post("/owner/tournaments/{tournament_id}/publish")
async def publish_tournament(
    tournament_id: uuid.UUID,
    ctx: CurrentContext = Depends(require_permission("bookings.write")),
    db: AsyncSession = Depends(get_db),
):
    t = await db.get(Tournament, tournament_id)
    if not t or t.tenant_id != ctx.tenant_id:
        raise NotFoundException("Tournament not found")

    # Player wins over tournaments: create_booking_with_conflict_check rejects if any player booking/hold exists
    cur_date = t.start_date
    while cur_date <= t.end_date:
        start_dt = datetime.combine(cur_date, t.daily_start_time, tzinfo=timezone.utc)
        end_dt = datetime.combine(cur_date, t.daily_end_time, tzinfo=timezone.utc)
        await create_booking_with_conflict_check(
            db,
            tenant_id=ctx.tenant_id,
            venue_id=t.venue_id,
            ground_id=t.ground_id,
            part_ids=[],
            customer_id=None,
            sport_id=None,
            start_time=start_dt,
            end_time=end_dt,
            booking_type="TOURNAMENT",
            notes=f"Tournament: {t.name}",
            created_by_user_id=ctx.user.id,
        )
        cur_date += timedelta(days=1)

    t.status = "PUBLISHED"
    await db.flush()
    return {"id": str(t.id), "status": t.status}


class SelfBookRequest(BaseModel):
    tenant_id: uuid.UUID
    venue_id: uuid.UUID
    ground_id: uuid.UUID
    part_ids: list[uuid.UUID] = []
    start_time: datetime
    end_time: datetime
    customer_name: str
    customer_phone: str
    customer_email: str | None = None
    source: str = "QR"


@router.get("/public/qr/{token}")
async def resolve_qr_token(token: str, db: AsyncSession = Depends(get_db)):
    qr = (
        await db.execute(select(BookingQRCode).where(BookingQRCode.token == token, BookingQRCode.is_active.is_(True)))
    ).scalar_one_or_none()
    if not qr:
        raise NotFoundException("QR code is invalid or deactivated")

    qr.scans_count += 1
    tenant = await db.get(Tenant, qr.tenant_id)
    if not tenant or not tenant.is_active:
        raise NotFoundException("Turf business not found")

    venues = (await db.execute(select(Venue).where(Venue.tenant_id == tenant.id, Venue.is_active.is_(True)))).scalars().all()
    grounds = (await db.execute(select(Ground).where(Ground.tenant_id == tenant.id, Ground.is_active.is_(True)))).scalars().all()

    s = tenant.settings or {}
    return {
        "qr": {"title": qr.title, "preselected_ground_id": str(qr.ground_id) if qr.ground_id else None},
        "tenant": {
            "id": str(tenant.id),
            "name": s.get("display_name") or tenant.name,
            "tagline": s.get("tagline") or "",
            "logo_url": s.get("logo_url") or "",
            "slug": tenant.slug,
            "currency": tenant.currency,
        },
        "venues": [{"id": str(v.id), "name": v.name, "city": v.city} for v in venues],
        "grounds": [{"id": str(g.id), "venue_id": str(g.venue_id), "name": g.name, "parts_count": g.parts_count} for g in grounds],
    }


@router.post("/public/bookings/self-book", status_code=201)
async def public_self_book(body: SelfBookRequest, db: AsyncSession = Depends(get_db)):
    """Customer self-booking via QR or Direct Link (Pay at Turf)."""
    cust = (
        await db.execute(
            select(Customer).where(Customer.tenant_id == body.tenant_id, Customer.phone == body.customer_phone)
        )
    ).scalar_one_or_none()
    if not cust:
        cust = Customer(
            tenant_id=body.tenant_id,
            name=body.customer_name,
            phone=body.customer_phone,
            email=body.customer_email,
        )
        db.add(cust)
        await db.flush()

    booking = await create_booking_with_conflict_check(
        db,
        tenant_id=body.tenant_id,
        venue_id=body.venue_id,
        ground_id=body.ground_id,
        part_ids=body.part_ids,
        customer_id=cust.id,
        sport_id=None,
        start_time=body.start_time,
        end_time=body.end_time,
        booking_type=body.source,
    )
    return {
        "booking_id": str(booking.id),
        "reference": f"TOS-{str(booking.id)[:6].upper()}",
        "status": booking.status,
        "payment_status": booking.payment_status,
        "final_amount": float(booking.final_amount),
    }
