from datetime import date, datetime, time, timedelta, timezone
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.bookings import Booking, PricingRule
from app.models.saas import Sport


@pytest.mark.asyncio
async def test_player_quote_and_availability_respect_sport_and_part(
    client: AsyncClient, db_session: AsyncSession
):
    discovery = await client.get("/api/v1/public/tenants/kothrud-arena")
    assert discovery.status_code == 200
    data = discovery.json()
    tenant_id = uuid.UUID(data["tenant"]["id"])
    ground = data["grounds"][0]
    ground_id = uuid.UUID(ground["id"])
    venue_id = uuid.UUID(ground["venue_id"])
    part_id = uuid.UUID(ground["parts"][0]["id"])

    football = Sport(code="football", name="Football")
    db_session.add(football)
    await db_session.flush()
    db_session.add(
        PricingRule(
            tenant_id=tenant_id,
            ground_id=ground_id,
            sport_id=football.id,
            hourly_rate=1200,
            currency="INR",
        )
    )
    await db_session.flush()

    discovery = await client.get("/api/v1/public/tenants/kothrud-arena")
    assert football.id.hex in discovery.text or str(football.id) in discovery.text

    target_date = date.today() + timedelta(days=2)
    start = datetime.combine(target_date, time(13, 30), tzinfo=timezone.utc)
    end = start + timedelta(hours=1)
    booking = await client.post(
        "/api/v1/public/bookings/self-book",
        json={
            "tenant_id": str(tenant_id),
            "venue_id": str(venue_id),
            "ground_id": str(ground_id),
            "part_ids": [str(part_id)],
            "sport_id": str(football.id),
            "start_time": start.isoformat(),
            "end_time": end.isoformat(),
            "customer_name": "Aarav Player",
            "customer_phone": "9876543210",
            "source": "WEB",
        },
    )
    assert booking.status_code == 201
    assert booking.json()["final_amount"] == 1200.0

    quote = await client.post(
        "/api/v1/bookings/quote",
        json={
            "tenant_id": str(tenant_id),
            "ground_id": str(ground_id),
            "sport_id": str(football.id),
            "part_ids": [str(part_id)],
            "start_time": start.isoformat(),
            "end_time": end.isoformat(),
        },
    )
    assert quote.status_code == 200
    assert quote.json()["total_amount"] == booking.json()["final_amount"]

    params = {
        "tenant_id": str(tenant_id),
        "ground_id": str(ground_id),
        "target_date": target_date.isoformat(),
    }
    part_availability = await client.get(
        "/api/v1/availability",
        params={**params, "part_ids": str(part_id)},
    )
    slot = next(
        item
        for item in part_availability.json()["slots"]
        if item["start_time"].startswith(f"{target_date.isoformat()}T19:00")
    )
    assert slot["status"] == "RESERVED"

    hold_start = end
    hold_end = hold_start + timedelta(hours=1)
    hold = await client.post(
        "/api/v1/bookings/hold",
        json={
            "tenant_id": str(tenant_id),
            "venue_id": str(venue_id),
            "ground_id": str(ground_id),
            "part_ids": [str(part_id)],
            "sport_id": str(football.id),
            "start_time": hold_start.isoformat(),
            "end_time": hold_end.isoformat(),
        },
    )
    assert hold.status_code == 201
    held_booking = await db_session.get(Booking, uuid.UUID(hold.json()["booking_id"]))
    assert held_booking is not None
    held_booking.hold_expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await db_session.flush()

    after_expiry = await client.post(
        "/api/v1/public/bookings/self-book",
        json={
            "tenant_id": str(tenant_id),
            "venue_id": str(venue_id),
            "ground_id": str(ground_id),
            "part_ids": [str(part_id)],
            "sport_id": str(football.id),
            "start_time": hold_start.isoformat(),
            "end_time": hold_end.isoformat(),
            "customer_name": "Mira Player",
            "customer_phone": "9876543211",
            "source": "WEB",
        },
    )
    assert after_expiry.status_code == 201
