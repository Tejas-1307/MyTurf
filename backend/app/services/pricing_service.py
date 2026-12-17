import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import TurfOSException
from app.models.bookings import PricingRule
from app.models.operations import Ground, Venue
from app.models.tenant import Tenant


@dataclass(frozen=True)
class BookingPrice:
    price_mode: str
    rate: float
    hourly_rate: float
    daily_rate: float | None
    hours: float
    days: int
    total_amount: float
    currency: str


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


async def calculate_booking_price(
    db: AsyncSession,
    *,
    tenant_id: uuid.UUID,
    ground_id: uuid.UUID,
    sport_id: uuid.UUID | None,
    part_count: int,
    start_time: datetime,
    end_time: datetime,
    currency: str,
    require_pricing: bool,
) -> BookingPrice:
    start_utc = _as_utc(start_time)
    end_utc = _as_utc(end_time)
    hours = (end_utc - start_utc).total_seconds() / 3600
    if hours <= 0:
        raise TurfOSException(400, "Invalid time range", "invalid_time_range")

    rules = (
        await db.execute(
            select(PricingRule).where(
                PricingRule.tenant_id == tenant_id,
                PricingRule.ground_id == ground_id,
                PricingRule.is_active.is_(True),
            )
        )
    ).scalars().all()
    rule = next((item for item in rules if item.sport_id == sport_id), None)
    if rule is None:
        rule = next((item for item in rules if item.sport_id is None), None)
    if rule is None and sport_id is None and rules:
        rule = rules[0]
    if rule is None:
        if sport_id is not None:
            raise TurfOSException(400, "Pricing is not configured for this sport", "missing_sport_price")
        if require_pricing:
            raise TurfOSException(400, "Pricing is not configured for this ground", "missing_price")
        return BookingPrice("HOURLY", 0.0, 0.0, None, hours, 1, 0.0, currency)

    price_mode = rule.price_mode.upper()
    hourly_rate = float(rule.hourly_rate)
    daily_rate = float(rule.daily_rate) if rule.daily_rate is not None else None
    if price_mode == "HOURLY":
        if hourly_rate <= 0:
            raise TurfOSException(400, "Hourly pricing is not configured", "missing_hourly_price")
        days = (end_utc.date() - start_utc.date()).days + 1
        total_amount = round(hourly_rate * part_count * hours, 2)
        return BookingPrice(
            price_mode, hourly_rate, hourly_rate, daily_rate, hours, days, total_amount, rule.currency
        )

    if price_mode != "DAILY":
        raise TurfOSException(500, "Pricing mode is invalid", "invalid_price_mode")
    if daily_rate is None or daily_rate <= 0:
        raise TurfOSException(400, "Daily pricing is not configured", "missing_daily_price")

    ground = await db.get(Ground, ground_id)
    venue = await db.get(Venue, ground.venue_id) if ground else None
    tenant = await db.get(Tenant, tenant_id)
    if not ground or not venue or not tenant:
        raise TurfOSException(400, "Ground booking settings are unavailable", "invalid_ground")
    try:
        venue_timezone = ZoneInfo(venue.timezone)
    except ZoneInfoNotFoundError as exc:
        raise TurfOSException(500, "Venue timezone is invalid", "invalid_timezone") from exc

    booking_settings = (tenant.settings or {}).get("booking", {})
    opening_time = time.fromisoformat(booking_settings.get("default_open_time", "06:00"))
    closing_time = time.fromisoformat(booking_settings.get("default_close_time", "23:00"))
    if closing_time <= opening_time:
        raise TurfOSException(500, "Venue booking hours are invalid", "invalid_booking_hours")
    local_start = start_utc.astimezone(venue_timezone)
    local_end = end_utc.astimezone(venue_timezone)
    if (
        local_start.date() > local_end.date()
        or local_start.time().replace(tzinfo=None) != opening_time
        or local_end.time().replace(tzinfo=None) != closing_time
    ):
        raise TurfOSException(
            400,
            "Daily pricing requires a booking for the full venue opening hours",
            "daily_booking_requires_full_day",
        )

    days = (local_end.date() - local_start.date()).days + 1
    total_amount = round(daily_rate * part_count * days, 2)
    return BookingPrice(
        price_mode, daily_rate, hourly_rate, daily_rate, hours, days, total_amount, rule.currency
    )
