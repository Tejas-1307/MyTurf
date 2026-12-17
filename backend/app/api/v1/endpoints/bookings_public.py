import hashlib
import hmac
import json
import re
import uuid
from datetime import date, datetime, time, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.deps import CurrentContext, require_permission
from app.core.exceptions import NotFoundException, TurfOSException
from app.core.tenant_context import set_bypass_rls, set_tenant_context
from app.models.bookings import (
    Booking,
    BookingPart,
    BookingPayment,
    BookingPaymentOrder,
    Customer,
    PricingRule,
)
from app.models.operations import Ground, GroundPart, Venue
from app.models.phase4 import BookingQRCode, Tournament, WebhookEvent
from app.models.saas import Sport
from app.models.tenant import Tenant
from app.services.booking_service import create_booking_with_conflict_check
from app.services.pricing_service import calculate_booking_price
from app.services.razorpay_gateway import (
    PaymentGatewayError,
    PaymentGatewayNotConfigured,
    RazorpayRouteGateway,
    get_razorpay_gateway,
)

router = APIRouter(tags=["Public Booking & Payments"])
settings = get_settings()

_PUBLIC_LABEL_KEYS = {
    "business",
    "venue",
    "ground",
    "sport",
    "parts",
    "date",
    "book_button",
}
_PUBLIC_FEATURE_KEYS = {
    "memberships",
    "tournaments",
    "online_payments",
    "daily_pricing",
}


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


async def _public_grounds(
    tenant_id: uuid.UUID,
    grounds: list[Ground],
    db: AsyncSession,
) -> list[dict[str, object]]:
    ground_ids = [ground.id for ground in grounds]
    if not ground_ids:
        return []

    parts = (
        await db.execute(
            select(GroundPart).where(
                GroundPart.tenant_id == tenant_id,
                GroundPart.ground_id.in_(ground_ids),
                GroundPart.is_active.is_(True),
            )
        )
    ).scalars().all()
    sport_rows = (
        await db.execute(
            select(PricingRule.ground_id, Sport.id, Sport.name)
            .join(Sport, Sport.id == PricingRule.sport_id)
            .where(
                PricingRule.tenant_id == tenant_id,
                PricingRule.ground_id.in_(ground_ids),
                PricingRule.is_active.is_(True),
                Sport.is_active.is_(True),
            )
        )
    ).all()
    pricing_rules = (
        await db.execute(
            select(PricingRule).where(
                PricingRule.tenant_id == tenant_id,
                PricingRule.ground_id.in_(ground_ids),
                PricingRule.is_active.is_(True),
            )
        )
    ).scalars().all()
    parts_by_ground: dict[uuid.UUID, list[GroundPart]] = {}
    for part in parts:
        parts_by_ground.setdefault(part.ground_id, []).append(part)
    sports_by_ground: dict[uuid.UUID, dict[uuid.UUID, dict[str, str]]] = {}
    pricing_by_ground: dict[uuid.UUID, list[dict[str, object]]] = {}
    for ground_id, sport_id, sport_name in sport_rows:
        sports_by_ground.setdefault(ground_id, {})[sport_id] = {
            "id": str(sport_id),
            "name": sport_name,
        }
    for rule in pricing_rules:
        pricing_by_ground.setdefault(rule.ground_id, []).append(
            {
                "sport_id": str(rule.sport_id) if rule.sport_id else None,
                "price_mode": rule.price_mode,
                "hourly_rate": float(rule.hourly_rate),
                "daily_rate": float(rule.daily_rate) if rule.daily_rate is not None else None,
                "currency": rule.currency,
            }
        )

    return [
        {
            "id": str(ground.id),
            "venue_id": str(ground.venue_id),
            "name": ground.name,
            "parts_count": ground.parts_count,
            "parts": [
                {"id": str(part.id), "name": part.name, "part_index": part.part_index}
                for part in sorted(parts_by_ground.get(ground.id, []), key=lambda item: item.part_index)
            ],
            "sports": list(sports_by_ground.get(ground.id, {}).values()),
            "pricing_rules": pricing_by_ground.get(ground.id, []),
        }
        for ground in grounds
    ]


def _public_tenant_fields(tenant: Tenant) -> dict[str, object]:
    stored = tenant.settings or {}
    site = stored.get("public_site")
    site = site if isinstance(site, dict) else {}
    theme = site.get("theme")
    theme = theme if isinstance(theme, dict) else {}
    color = theme.get("primary_color") or stored.get("primary_brand_color")
    if not isinstance(color, str) or re.fullmatch(r"#[0-9a-fA-F]{6}", color) is None:
        color = "#18330C"

    raw_logo_url = stored.get("logo_url", "")
    logo_url = ""
    if isinstance(raw_logo_url, str) and raw_logo_url:
        parsed_logo = urlsplit(raw_logo_url)
        if (
            (parsed_logo.scheme in {"http", "https"} and parsed_logo.netloc)
            or (raw_logo_url.startswith("/") and not raw_logo_url.startswith("//"))
        ):
            logo_url = raw_logo_url[:2048]

    raw_labels = site.get("labels", stored.get("labels", {}))
    labels = {
        key: value.strip()[:60]
        for key, value in raw_labels.items()
        if key in _PUBLIC_LABEL_KEYS and isinstance(value, str) and value.strip()
    } if isinstance(raw_labels, dict) else {}

    raw_features = site.get("features", stored.get("features", {}))
    features = {
        key: value
        for key, value in raw_features.items()
        if key in _PUBLIC_FEATURE_KEYS and isinstance(value, bool)
    } if isinstance(raw_features, dict) else {}
    booking = stored.get("booking")
    booking = booking if isinstance(booking, dict) else {}
    payments = stored.get("payments")
    payments = payments if isinstance(payments, dict) else {}
    route_details = stored.get("razorpay_route")
    route_details = route_details if isinstance(route_details, dict) else {}
    online_booking = booking.get("allow_self_booking", True)
    pay_at_venue = payments.get("allow_pay_at_venue", True)
    features["online_booking"] = online_booking if isinstance(online_booking, bool) else True
    features["pay_at_venue"] = pay_at_venue if isinstance(pay_at_venue, bool) else True
    features["online_payments"] = (
        route_details.get("payout_status") == "READY"
        and get_razorpay_gateway().ready_for_payments
    )

    display_name = stored.get("display_name")
    tagline = stored.get("tagline")
    return {
        "id": str(tenant.id),
        "name": display_name.strip()[:60] if isinstance(display_name, str) and display_name.strip() else tenant.name,
        "tagline": tagline.strip()[:100] if isinstance(tagline, str) else "",
        "logo_url": logo_url,
        "slug": tenant.slug,
        "currency": tenant.currency,
        "timezone": tenant.timezone,
        "primary_brand_color": color,
        "theme": {"primary_color": color},
        "labels": labels,
        "features": features,
    }


async def _public_tenant_response(tenant: Tenant, db: AsyncSession) -> dict[str, object]:
    await set_tenant_context(db, tenant.id)
    venues = (
        await db.execute(
            select(Venue).where(
                Venue.tenant_id == tenant.id,
                Venue.is_active.is_(True),
            )
        )
    ).scalars().all()
    grounds = (
        await db.execute(
            select(Ground).where(
                Ground.tenant_id == tenant.id,
                Ground.is_active.is_(True),
            )
        )
    ).scalars().all()
    return {
        "tenant": _public_tenant_fields(tenant),
        "venues": [{"id": str(v.id), "name": v.name, "city": v.city} for v in venues],
        "grounds": await _public_grounds(tenant.id, grounds, db),
    }


def _normalized_hostname(value: str) -> str:
    value = value.split(",", 1)[0].strip()
    if not value:
        return ""
    try:
        return (urlsplit(f"//{value}").hostname or "").lower().rstrip(".")
    except ValueError:
        return ""


def _tenant_matches_host(tenant: Tenant, host: str) -> bool:
    site = (tenant.settings or {}).get("public_site")
    site = site if isinstance(site, dict) else {}
    custom_domain = site.get("custom_domain")
    if isinstance(custom_domain, str) and _normalized_hostname(custom_domain) == host:
        return True

    subdomain = site.get("subdomain", tenant.slug)
    if not isinstance(subdomain, str) or re.fullmatch(r"[a-z0-9-]+", subdomain.lower()) is None:
        return False
    root_domain = _normalized_hostname(settings.PUBLIC_ROOT_DOMAIN)
    return bool(root_domain and host == f"{subdomain.lower()}.{root_domain}")


class QuoteRequest(BaseModel):
    tenant_id: uuid.UUID
    ground_id: uuid.UUID
    part_ids: list[uuid.UUID] = Field(default_factory=list)
    sport_id: uuid.UUID | None = None
    start_time: datetime
    end_time: datetime

    @field_validator("start_time", "end_time")
    @classmethod
    def require_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("booking times must include a timezone")
        return value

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
    return await _public_tenant_response(tenant, db)


@router.get("/public/tenants")
async def list_public_tenants(db: AsyncSession = Depends(get_db)):
    tenants = (
        await db.execute(
            select(Tenant).where(Tenant.is_active.is_(True)).order_by(Tenant.name)
        )
    ).scalars().all()
    directory = []
    for tenant in tenants:
        await set_tenant_context(db, tenant.id)
        venue_cities = (
            await db.execute(
                select(Venue.city).where(
                    Venue.tenant_id == tenant.id,
                    Venue.is_active.is_(True),
                )
            )
        ).scalars().all()
        ground_count = await db.scalar(
            select(func.count(Ground.id)).where(
                Ground.tenant_id == tenant.id,
                Ground.is_active.is_(True),
            )
        )
        directory.append(
            {
                **_public_tenant_fields(tenant),
                "city": venue_cities[0] if venue_cities else "",
                "venue_count": len(venue_cities),
                "ground_count": ground_count or 0,
            }
        )
    return {"tenants": directory}


@router.get("/public/site")
async def resolve_public_site(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    host = _normalized_hostname(
        request.headers.get("x-forwarded-host")
        or request.headers.get("host", "")
    )
    if not host:
        raise NotFoundException("Turf business not found")
    tenants = (
        await db.execute(
            select(Tenant).where(Tenant.is_active.is_(True))
        )
    ).scalars().all()
    tenant = next((item for item in tenants if _tenant_matches_host(item, host)), None)
    if not tenant:
        raise NotFoundException("Turf business not found")
    return await _public_tenant_response(tenant, db)


@router.get("/public/domain-check")
async def check_public_domain(
    domain: str = Query(..., min_length=1, max_length=253),
    db: AsyncSession = Depends(get_db),
):
    """Allow Caddy to issue on-demand certificates only for published site hosts."""
    host = _normalized_hostname(domain)
    if not host or host != domain.strip().lower().rstrip("."):
        raise NotFoundException("Public domain not found")
    root_domain = _normalized_hostname(settings.PUBLIC_ROOT_DOMAIN)
    if host == root_domain:
        return {"allowed": True}
    tenants = (
        await db.execute(
            select(Tenant).where(Tenant.is_active.is_(True))
        )
    ).scalars().all()
    if not any(_tenant_matches_host(tenant, host) for tenant in tenants):
        raise NotFoundException("Public domain not found")
    return {"allowed": True}


@router.get("/availability")
async def check_availability(
    tenant_id: uuid.UUID,
    ground_id: uuid.UUID,
    target_date: date = Query(...),
    part_ids: list[uuid.UUID] = Query(default=[]),
    db: AsyncSession = Depends(get_db),
):
    """Return venue-local hourly slots with real database availability."""
    tenant = await db.get(Tenant, tenant_id)
    if not tenant or not tenant.is_active:
        raise NotFoundException("Turf business not found")
    await set_tenant_context(db, tenant.id)
    ground = (
        await db.execute(
            select(Ground).where(
                Ground.id == ground_id,
                Ground.tenant_id == tenant_id,
                Ground.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if not ground:
        raise NotFoundException("Ground not found")
    venue = await db.get(Venue, ground.venue_id)
    if not venue or not venue.is_active or venue.tenant_id != tenant_id:
        raise NotFoundException("Venue not found")
    if part_ids:
        if len(set(part_ids)) != len(part_ids):
            raise TurfOSException(400, "Ground parts must be unique", "duplicate_parts")
        valid_part_ids = set(
            (
                await db.execute(
                    select(GroundPart.id).where(
                        GroundPart.tenant_id == tenant_id,
                        GroundPart.ground_id == ground_id,
                        GroundPart.id.in_(part_ids),
                        GroundPart.is_active.is_(True),
                    )
                )
            ).scalars().all()
        )
        if valid_part_ids != set(part_ids):
            raise TurfOSException(400, "Invalid ground part selection", "invalid_parts")

    venue_timezone = ZoneInfo(venue.timezone)
    booking_settings = tenant.settings.get("booking", {})
    if not booking_settings.get("allow_self_booking", True):
        raise TurfOSException(403, "Online self-booking is disabled", "self_booking_disabled")
    opening_time = time.fromisoformat(booking_settings.get("default_open_time", "06:00"))
    closing_time = time.fromisoformat(booking_settings.get("default_close_time", "23:00"))
    advance_days = int(booking_settings.get("advance_booking_days", 30))
    if closing_time <= opening_time:
        raise TurfOSException(500, "Venue booking hours are invalid", "invalid_booking_hours")

    now = datetime.now(timezone.utc)
    local_now = now.astimezone(venue_timezone)
    day_start_local = datetime.combine(target_date, opening_time, tzinfo=venue_timezone)
    day_end_local = datetime.combine(target_date, closing_time, tzinfo=venue_timezone)
    day_start = day_start_local.astimezone(timezone.utc)
    day_end = day_end_local.astimezone(timezone.utc)

    availability_stmt = (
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
    if part_ids:
        availability_stmt = availability_stmt.where(BookingPart.ground_part_id.in_(part_ids))
    active_parts = (await db.execute(availability_stmt)).all()

    slots = []
    cur_local = day_start_local
    latest_date = local_now.date() + timedelta(days=advance_days)
    while cur_local + timedelta(hours=1) <= day_end_local:
        nxt_local = cur_local + timedelta(hours=1)
        cur = cur_local.astimezone(timezone.utc)
        nxt = nxt_local.astimezone(timezone.utc)
        if target_date < local_now.date() or cur <= now:
            status = "UNAVAILABLE"
        elif target_date > latest_date:
            status = "NOT_YET_OPEN"
        else:
            status = "AVAILABLE"
        for bp, b_status, hold_exp in active_parts:
            if status != "AVAILABLE":
                break
            if _as_utc(bp.start_time) < nxt and _as_utc(bp.end_time) > cur:
                if b_status == "PENDING" and hold_exp and _as_utc(hold_exp) < now:
                    continue  # Expired hold does not block
                status = "PAYMENT_PENDING" if b_status == "PENDING" else "RESERVED"
                break
        slots.append(
            {
                "start_time": cur_local.isoformat(),
                "end_time": nxt_local.isoformat(),
                "status": status,
            }
        )
        cur_local = nxt_local

    return {"ground_id": str(ground_id), "date": target_date.isoformat(), "slots": slots}


@router.post("/bookings/quote")
async def get_booking_quote(body: QuoteRequest, db: AsyncSession = Depends(get_db)):
    start_time = _as_utc(body.start_time)
    end_time = _as_utc(body.end_time)
    duration_hours = (end_time - start_time).total_seconds() / 3600
    if duration_hours <= 0 or duration_hours > 24:
        raise TurfOSException(400, "Invalid time range", "invalid_time_range")

    tenant = await db.get(Tenant, body.tenant_id)
    if not tenant or not tenant.is_active:
        raise NotFoundException("Turf or ground not found")
    await set_tenant_context(db, tenant.id)
    ground = (
        await db.execute(
            select(Ground).where(
                Ground.id == body.ground_id,
                Ground.tenant_id == body.tenant_id,
                Ground.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if not ground:
        raise NotFoundException("Turf or ground not found")

    if len(set(body.part_ids)) != len(body.part_ids):
        raise TurfOSException(400, "Ground parts must be unique", "duplicate_parts")

    part_count = len(body.part_ids)
    if body.part_ids:
        valid_part_ids = set(
            (
                await db.execute(
                    select(GroundPart.id).where(
                        GroundPart.tenant_id == body.tenant_id,
                        GroundPart.ground_id == body.ground_id,
                        GroundPart.id.in_(body.part_ids),
                        GroundPart.is_active.is_(True),
                    )
                )
            ).scalars().all()
        )
        if valid_part_ids != set(body.part_ids):
            raise TurfOSException(400, "Invalid ground part selection", "invalid_parts")
        part_count = len(valid_part_ids)
    else:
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
    if part_count == 0:
        raise TurfOSException(400, "No active ground parts found", "no_ground_parts")

    if body.sport_id:
        sport = await db.get(Sport, body.sport_id)
        if not sport or not sport.is_active:
            raise TurfOSException(400, "Sport is not available", "invalid_sport")

    price = await calculate_booking_price(
        db,
        tenant_id=body.tenant_id,
        ground_id=body.ground_id,
        sport_id=body.sport_id,
        part_count=part_count,
        start_time=start_time,
        end_time=end_time,
        currency=tenant.currency,
        require_pricing=True,
    )
    if price.price_mode == "HOURLY" and not price.hours.is_integer():
        raise TurfOSException(400, "Hourly bookings must use full-hour durations", "invalid_time_range")
    return {
        "price_mode": price.price_mode,
        "rate": price.rate,
        "hourly_rate": price.hourly_rate,
        "daily_rate": price.daily_rate,
        "parts": part_count,
        "hours": price.hours,
        "days": price.days,
        "total_amount": price.total_amount,
        "currency": price.currency,
    }


@router.post("/bookings/hold", status_code=201)
async def create_booking_hold(body: HoldRequest, db: AsyncSession = Depends(get_db)):
    """Create a 10-minute temporary booking hold."""
    tenant = await db.get(Tenant, body.tenant_id)
    if not tenant or not tenant.is_active:
        raise NotFoundException("Turf business not found")
    await set_tenant_context(db, tenant.id)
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
    booking.hold_expires_at = datetime.now(timezone.utc) + timedelta(
        minutes=settings.BOOKING_HOLD_DURATION_MINUTES
    )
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
    gateway: RazorpayRouteGateway = Depends(get_razorpay_gateway),
):
    raw_body = await request.body()
    try:
        webhook_secret = gateway.webhook_secret()
    except PaymentGatewayNotConfigured as exc:
        raise TurfOSException(503, str(exc), "payment_gateway_not_configured") from exc
    expected_sig = hmac.new(webhook_secret.encode(), raw_body, hashlib.sha256).hexdigest()
    if not x_razorpay_signature or not hmac.compare_digest(expected_sig, x_razorpay_signature):
        raise TurfOSException(400, "Invalid webhook signature", "invalid_signature")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise TurfOSException(400, "Invalid webhook body", "invalid_webhook_body") from exc
    event_id = payload.get("id")
    event_type = payload.get("event")
    if not isinstance(event_id, str) or not event_id or not isinstance(event_type, str):
        raise TurfOSException(400, "Webhook event ID and type are required.", "invalid_webhook_event")

    dialect = db.bind.dialect.name if db.bind else ""
    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as dialect_insert
    elif dialect == "sqlite":
        from sqlalchemy.dialects.sqlite import insert as dialect_insert
    else:
        raise TurfOSException(500, "Unsupported database for payment webhooks.", "unsupported_database")
    inserted = await db.execute(
        dialect_insert(WebhookEvent)
        .values(
            event_id=event_id,
            event_type=event_type,
            payload={"event": event_type},
            status="RECEIVED",
        )
        .on_conflict_do_nothing(index_elements=["event_id"])
        .returning(WebhookEvent.id)
    )
    webhook_id = inserted.scalar_one_or_none()
    if webhook_id is None:
        return {"status": "duplicate_ignored", "event_id": event_id}

    if event_type not in {"payment.captured", "payment.failed"}:
        event = await db.get(WebhookEvent, webhook_id)
        if event:
            event.status = "IGNORED"
        return {"status": "ignored_event", "event_id": event_id}
    event_payload = payload.get("payload")
    payment_node = event_payload.get("payment") if isinstance(event_payload, dict) else None
    payment = payment_node.get("entity") if isinstance(payment_node, dict) else None
    if not isinstance(payment, dict) or not isinstance(payment.get("order_id"), str):
        raise TurfOSException(400, "Payment order details are missing.", "invalid_payment_event")
    provider_order_id = payment["order_id"]

    await set_bypass_rls(db, True)
    payment_order = (
        await db.execute(
            select(BookingPaymentOrder)
            .where(BookingPaymentOrder.provider_order_id == provider_order_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not payment_order:
        await set_bypass_rls(db, False)
        event = await db.get(WebhookEvent, webhook_id)
        if event:
            event.status = "UNMATCHED_ORDER"
            event.payload = {
                "event": event_type,
                "provider_order_id": provider_order_id,
                "provider_payment_id": payment.get("id"),
            }
        return {"status": "unmatched_order", "event_id": event_id}
    await set_bypass_rls(db, False)
    await set_tenant_context(db, payment_order.tenant_id)
    booking = (
        await db.execute(
            select(Booking).where(Booking.id == payment_order.booking_id).with_for_update()
        )
    ).scalar_one_or_none()
    if not booking:
        await set_bypass_rls(db, False)
        raise NotFoundException("Booking for payment was not found")

    if event_type == "payment.failed":
        if payment_order.status == "CREATED":
            payment_order.status = "FAILED"
        event = await db.get(WebhookEvent, webhook_id)
        if event:
            event.status = "PAYMENT_FAILED"
            event.payload = {
                "event": event_type,
                "provider_order_id": provider_order_id,
                "provider_payment_id": payment.get("id"),
            }
        return {"status": "payment_failed", "event_id": event_id}

    provider_payment_id = payment.get("id")
    if (
        not isinstance(provider_payment_id, str)
        or payment.get("status") != "captured"
        or payment.get("captured") is not True
        or payment.get("amount") != payment_order.amount_paise
        or payment.get("currency") != payment_order.currency
    ):
        event = await db.get(WebhookEvent, webhook_id)
        if event:
            event.status = "PAYMENT_VALIDATION_FAILED"
            event.payload = {
                "event": event_type,
                "provider_order_id": provider_order_id,
                "provider_payment_id": provider_payment_id,
            }
        return {"status": "payment_validation_failed", "event_id": event_id}

    payment_order.provider_payment_id = provider_payment_id
    if payment_order.status in {"PAID", "REFUND_PENDING", "REFUNDED"}:
        return {"status": "already_processed", "event_id": event_id}

    now = datetime.now(timezone.utc)
    hold_expiry = booking.hold_expires_at
    if hold_expiry and hold_expiry.tzinfo is None:
        hold_expiry = hold_expiry.replace(tzinfo=timezone.utc)
    hold_is_active = (
        booking.status == "PENDING"
        and hold_expiry is not None
        and hold_expiry > now
    )
    can_reconfirm = booking.status in {"PENDING", "EXPIRED"}
    slot_conflict = not can_reconfirm
    if not hold_is_active and can_reconfirm:
        slot_conflict = (
            await db.execute(
                select(BookingPart)
                .where(
                    BookingPart.booking_id != booking.id,
                    BookingPart.tenant_id == booking.tenant_id,
                    BookingPart.ground_part_id.in_(
                        select(BookingPart.ground_part_id).where(
                            BookingPart.booking_id == booking.id
                        )
                    ),
                    BookingPart.is_active.is_(True),
                    BookingPart.start_time < booking.end_time,
                    BookingPart.end_time > booking.start_time,
                )
                .with_for_update()
            )
        ).scalars().first() is not None

    payment_record = BookingPayment(
        tenant_id=booking.tenant_id,
        booking_id=booking.id,
        amount=Decimal(payment_order.amount_paise) / Decimal(100),
        method="ONLINE",
        status="PAID",
        reference=provider_payment_id,
    )
    db.add(payment_record)

    if hold_is_active or (can_reconfirm and not slot_conflict):
        parts = (
            await db.execute(
                select(BookingPart).where(BookingPart.booking_id == booking.id)
            )
        ).scalars().all()
        for booking_part in parts:
            booking_part.is_active = True
        booking.status = "CONFIRMED"
        booking.payment_status = "PAID"
        payment_order.status = "PAID"
        webhook_status = "PROCESSED"
    else:
        booking.status = "EXPIRED"
        booking.payment_status = "REFUND_PENDING"
        payment_order.status = "REFUND_PENDING"
        payment_record.status = "REFUND_PENDING"
        try:
            refund = await gateway.refund_payment(
                provider_payment_id,
                payment_order.amount_paise,
            )
            refund_id = refund.get("id")
            if isinstance(refund_id, str):
                payment_order.provider_refund_id = refund_id
                payment_order.status = "REFUNDED"
                booking.payment_status = "REFUNDED"
                payment_record.status = "REFUNDED"
                webhook_status = "REFUNDED"
            else:
                webhook_status = "REFUND_PENDING"
        except PaymentGatewayError:
            webhook_status = "REFUND_PENDING"

    event = await db.get(WebhookEvent, webhook_id)
    if event:
        event.status = webhook_status
        event.payload = {
            "event": event_type,
            "provider_order_id": provider_order_id,
            "provider_payment_id": provider_payment_id,
        }
    return {"status": webhook_status.lower(), "event_id": event_id}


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
    part_ids: list[uuid.UUID] = Field(default_factory=list)
    sport_id: uuid.UUID | None = None
    start_time: datetime
    end_time: datetime
    customer_name: str = Field(min_length=1, max_length=200)
    customer_phone: str = Field(min_length=7, max_length=32, pattern=r"^\+?[0-9][0-9 ()-]{5,30}$")
    customer_email: EmailStr | None = None
    source: Literal["QR", "DIRECT_LINK", "WEB", "MOBILE"] = "DIRECT_LINK"

    @field_validator("start_time", "end_time")
    @classmethod
    def require_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("booking times must include a timezone")
        return value

    @field_validator("customer_name")
    @classmethod
    def normalize_customer_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("customer name is required")
        return normalized


class CheckoutRequest(SelfBookRequest):
    idempotency_key: uuid.UUID


@router.get("/public/qr/{token}")
async def resolve_qr_token(token: str, db: AsyncSession = Depends(get_db)):
    await set_bypass_rls(db, True)
    qr = (
        await db.execute(select(BookingQRCode).where(BookingQRCode.token == token, BookingQRCode.is_active.is_(True)))
    ).scalar_one_or_none()
    if not qr:
        raise NotFoundException("QR code is invalid or deactivated")

    await set_bypass_rls(db, False)
    await set_tenant_context(db, qr.tenant_id)
    qr.scans_count += 1
    tenant = await db.get(Tenant, qr.tenant_id)
    if not tenant or not tenant.is_active:
        raise NotFoundException("Turf business not found")

    return {
        "qr": {"title": qr.title, "preselected_ground_id": str(qr.ground_id) if qr.ground_id else None},
        **await _public_tenant_response(tenant, db),
    }


@router.post("/public/bookings/self-book", status_code=201)
async def public_self_book(body: SelfBookRequest, db: AsyncSession = Depends(get_db)):
    """Create a pay-at-venue booking when the owner has enabled that option."""
    tenant, venue, ground, start_time, end_time = await _prepare_public_booking(
        body,
        db,
        require_pay_at_venue=True,
    )

    cust = (
        await db.execute(
            select(Customer).where(
                Customer.tenant_id == body.tenant_id,
                Customer.phone == body.customer_phone,
            )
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
        venue_id=venue.id,
        ground_id=ground.id,
        part_ids=body.part_ids,
        customer_id=cust.id,
        sport_id=body.sport_id,
        start_time=start_time,
        end_time=end_time,
        booking_type=body.source,
    )
    return {
        "booking_id": str(booking.id),
        "reference": f"TOS-{str(booking.id)[:6].upper()}",
        "status": booking.status,
        "payment_status": booking.payment_status,
        "final_amount": float(booking.final_amount),
        "payment_method": "PAY_AT_VENUE",
    }


async def _prepare_public_booking(
    body: SelfBookRequest,
    db: AsyncSession,
    *,
    require_pay_at_venue: bool,
):
    tenant = await db.get(Tenant, body.tenant_id)
    if not tenant or not tenant.is_active:
        raise NotFoundException("Turf, venue, or ground not found")
    await set_tenant_context(db, tenant.id)
    venue = (
        await db.execute(
            select(Venue).where(
                Venue.id == body.venue_id,
                Venue.tenant_id == body.tenant_id,
                Venue.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    ground = (
        await db.execute(
            select(Ground).where(
                Ground.id == body.ground_id,
                Ground.tenant_id == body.tenant_id,
                Ground.venue_id == body.venue_id,
                Ground.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if not venue or not ground:
        raise NotFoundException("Turf, venue, or ground not found")

    start_time = _as_utc(body.start_time)
    end_time = _as_utc(body.end_time)
    duration_hours = (end_time - start_time).total_seconds() / 3600
    if duration_hours <= 0 or duration_hours > 24:
        raise TurfOSException(400, "Invalid time range", "invalid_time_range")

    venue_timezone = ZoneInfo(venue.timezone)
    local_now = datetime.now(timezone.utc).astimezone(venue_timezone)
    local_start = start_time.astimezone(venue_timezone)
    local_end = end_time.astimezone(venue_timezone)
    booking_settings = (tenant.settings or {}).get("booking", {})
    if not booking_settings.get("allow_self_booking", True):
        raise TurfOSException(403, "Online self-booking is disabled", "self_booking_disabled")
    payment_settings = (tenant.settings or {}).get("payments", {})
    if require_pay_at_venue and not payment_settings.get("allow_pay_at_venue", True):
        raise TurfOSException(400, "Pay-at-venue bookings are disabled", "pay_at_venue_disabled")
    opening_time = time.fromisoformat(booking_settings.get("default_open_time", "06:00"))
    closing_time = time.fromisoformat(booking_settings.get("default_close_time", "23:00"))
    advance_days = int(booking_settings.get("advance_booking_days", 30))
    latest_date = local_now.date() + timedelta(days=advance_days)
    if start_time <= datetime.now(timezone.utc):
        raise TurfOSException(400, "Booking time must be in the future", "booking_in_past")
    if local_start.date() > latest_date:
        raise TurfOSException(400, "Date is outside the booking window", "outside_booking_window")
    if local_start.date() != local_end.date() or local_start.date() < local_now.date():
        raise TurfOSException(400, "Booking must be on an open date", "date_not_open")
    if local_start.time().replace(tzinfo=None) < opening_time or local_end.time().replace(tzinfo=None) > closing_time:
        raise TurfOSException(400, "Booking is outside venue opening hours", "outside_opening_hours")
    await get_booking_quote(
        QuoteRequest(
            tenant_id=body.tenant_id,
            ground_id=body.ground_id,
            part_ids=body.part_ids,
            sport_id=body.sport_id,
            start_time=start_time,
            end_time=end_time,
        ),
        db=db,
    )

    return tenant, venue, ground, start_time, end_time


def _payment_status_token(payment_order_id: uuid.UUID) -> str:
    payment_order_id_hex = payment_order_id.hex
    signature = hmac.new(
        settings.SECRET_KEY.encode(),
        f"payment-status:{payment_order_id_hex}".encode(),
        hashlib.sha256,
    ).hexdigest()
    return f"{payment_order_id_hex}.{signature}"


def _checkout_response(
    payment_order: BookingPaymentOrder,
    booking: Booking,
    gateway: RazorpayRouteGateway,
) -> dict[str, object]:
    return {
        "booking_id": str(booking.id),
        "reference": f"TOS-{str(booking.id)[:6].upper()}",
        "status": booking.status,
        "payment_status": payment_order.status,
        "final_amount": float(booking.final_amount),
        "amount_paise": payment_order.amount_paise,
        "currency": payment_order.currency,
        "provider_order_id": payment_order.provider_order_id,
        "key_id": gateway.key_id,
        "public_status_token": _payment_status_token(payment_order.id),
        "hold_expires_at": booking.hold_expires_at.isoformat() if booking.hold_expires_at else None,
    }


@router.post("/public/bookings/checkout", status_code=201)
async def create_public_booking_checkout(
    body: CheckoutRequest,
    db: AsyncSession = Depends(get_db),
    gateway: RazorpayRouteGateway = Depends(get_razorpay_gateway),
):
    tenant, venue, ground, start_time, end_time = await _prepare_public_booking(
        body,
        db,
        require_pay_at_venue=False,
    )
    route_details = (tenant.settings or {}).get("razorpay_route")
    route_details = route_details if isinstance(route_details, dict) else {}
    account_id = route_details.get("linked_account_id")
    if route_details.get("payout_status") != "READY" or not isinstance(account_id, str):
        raise TurfOSException(
            409,
            "The venue has not completed online payout setup. Please pay at the venue or contact them.",
            "payout_not_ready",
        )
    try:
        key_id = gateway.key_id
        gateway.webhook_secret()
    except PaymentGatewayNotConfigured as exc:
        raise TurfOSException(503, str(exc), "payment_gateway_not_configured") from exc
    if tenant.currency != "INR":
        raise TurfOSException(400, "Razorpay Route currently requires INR.", "unsupported_currency")

    idempotency_key = str(body.idempotency_key)
    existing_order = (
        await db.execute(
            select(BookingPaymentOrder).where(
                BookingPaymentOrder.tenant_id == tenant.id,
                BookingPaymentOrder.idempotency_key == idempotency_key,
            )
        )
    ).scalar_one_or_none()
    if existing_order:
        booking = await db.get(Booking, existing_order.booking_id)
        if not booking:
            raise NotFoundException("Booking not found")
        if booking.status == "PENDING" and booking.hold_expires_at:
            hold_expires_at = (
                booking.hold_expires_at.replace(tzinfo=timezone.utc)
                if booking.hold_expires_at.tzinfo is None
                else booking.hold_expires_at
            )
            if hold_expires_at <= datetime.now(timezone.utc):
                raise TurfOSException(409, "This booking hold has expired.", "hold_expired")
        return {
            **_checkout_response(existing_order, booking, gateway),
            "customer": {
                "name": body.customer_name,
                "email": body.customer_email,
                "phone": body.customer_phone,
            },
            "business_name": tenant.name,
        }

    cust = (
        await db.execute(
            select(Customer).where(
                Customer.tenant_id == tenant.id,
                Customer.phone == body.customer_phone,
            )
        )
    ).scalar_one_or_none()
    if not cust:
        cust = Customer(
            tenant_id=tenant.id,
            name=body.customer_name,
            phone=body.customer_phone,
            email=body.customer_email,
        )
        db.add(cust)
        await db.flush()

    booking = await create_booking_with_conflict_check(
        db,
        tenant_id=tenant.id,
        venue_id=venue.id,
        ground_id=ground.id,
        part_ids=body.part_ids,
        customer_id=cust.id,
        sport_id=body.sport_id,
        start_time=start_time,
        end_time=end_time,
        booking_type=body.source,
    )
    amount_paise = int(
        (Decimal(str(booking.final_amount)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    )
    if amount_paise <= 0:
        raise TurfOSException(400, "A positive booking amount is required.", "invalid_payment_amount")
    booking.status = "PENDING"
    booking.payment_status = "UNPAID"
    booking.hold_expires_at = datetime.now(timezone.utc) + timedelta(
        minutes=settings.BOOKING_HOLD_DURATION_MINUTES
    )
    await db.flush()

    try:
        provider_order = await gateway.create_order(
            amount_paise=amount_paise,
            currency=tenant.currency,
            account_id=account_id,
            receipt=f"MT{booking.id.hex[:32]}",
            booking_id=str(booking.id),
        )
    except PaymentGatewayNotConfigured as exc:
        raise TurfOSException(503, str(exc), "payment_gateway_not_configured") from exc
    except PaymentGatewayError as exc:
        raise TurfOSException(502, str(exc), "payment_order_failed") from exc
    provider_order_id = provider_order.get("id")
    if not isinstance(provider_order_id, str) or not provider_order_id.startswith("order_"):
        raise TurfOSException(502, "Razorpay did not return an order ID.", "invalid_gateway_response")
    if provider_order.get("amount") != amount_paise or provider_order.get("currency") != tenant.currency:
        raise TurfOSException(502, "Razorpay returned an order with the wrong amount.", "invalid_gateway_response")

    payment_order_id = uuid.uuid4()
    token = _payment_status_token(payment_order_id)
    payment_order = BookingPaymentOrder(
        id=payment_order_id,
        tenant_id=tenant.id,
        booking_id=booking.id,
        provider_order_id=provider_order_id,
        idempotency_key=idempotency_key,
        public_token_hash=hashlib.sha256(token.encode()).hexdigest(),
        amount_paise=amount_paise,
        currency=tenant.currency,
        status="CREATED",
    )
    db.add(payment_order)
    await db.flush()
    return {
        **_checkout_response(payment_order, booking, gateway),
        "key_id": key_id,
        "customer": {
            "name": body.customer_name,
            "email": body.customer_email,
            "phone": body.customer_phone,
        },
        "business_name": tenant.name,
    }


@router.get("/public/payments/status/{public_token}")
async def get_public_payment_status(
    public_token: str,
    db: AsyncSession = Depends(get_db),
):
    parts = public_token.split(".", 1)
    if len(parts) != 2 or re.fullmatch(r"[0-9a-f]{32}", parts[0]) is None:
        raise NotFoundException("Payment status not found")
    try:
        payment_order_id = uuid.UUID(hex=parts[0])
    except ValueError as exc:
        raise NotFoundException("Payment status not found") from exc
    expected_token = _payment_status_token(payment_order_id)
    if not hmac.compare_digest(expected_token, public_token):
        raise NotFoundException("Payment status not found")

    await set_bypass_rls(db, True)
    payment_order = await db.get(BookingPaymentOrder, payment_order_id)
    if (
        not payment_order
        or not payment_order.public_token_hash
        or not hmac.compare_digest(
            payment_order.public_token_hash,
            hashlib.sha256(public_token.encode()).hexdigest(),
        )
    ):
        await set_bypass_rls(db, False)
        raise NotFoundException("Payment status not found")
    await set_bypass_rls(db, False)
    await set_tenant_context(db, payment_order.tenant_id)
    booking = await db.get(Booking, payment_order.booking_id)
    if not booking:
        raise NotFoundException("Booking not found")
    return {
        "payment_status": payment_order.status,
        "booking_status": booking.status,
        "reference": f"TOS-{str(booking.id)[:6].upper()}",
        "final_amount": float(booking.final_amount),
        "hold_expires_at": booking.hold_expires_at.isoformat() if booking.hold_expires_at else None,
    }
