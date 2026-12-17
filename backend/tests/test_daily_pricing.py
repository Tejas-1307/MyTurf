from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_owner_hourly_rate_updates_public_quote(client: AsyncClient):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    discovery = await client.get("/api/v1/public/tenants/kothrud-arena")
    ground = discovery.json()["grounds"][0]
    target_date = date.today() + timedelta(days=2)
    local_timezone = ZoneInfo(discovery.json()["tenant"]["timezone"])
    start = datetime.combine(target_date, time(18), tzinfo=local_timezone)

    update = await client.patch(
        f"/api/v1/owner/grounds/{ground['id']}",
        headers=headers,
        json={"price_mode": "HOURLY", "hourly_rate": 750},
    )
    assert update.status_code == 200
    assert update.json()["price_mode"] == "HOURLY"
    assert update.json()["hourly_rate"] == 750.0

    quote = await client.post(
        "/api/v1/bookings/quote",
        json={
            "tenant_id": discovery.json()["tenant"]["id"],
            "ground_id": ground["id"],
            "part_ids": [],
            "start_time": start.isoformat(),
            "end_time": (start + timedelta(hours=2)).isoformat(),
        },
    )
    assert quote.status_code == 200
    assert quote.json()["price_mode"] == "HOURLY"
    assert quote.json()["hours"] == 2
    assert quote.json()["total_amount"] == 3000.0


@pytest.mark.asyncio
async def test_owner_can_configure_daily_pricing_and_full_day_booking(client: AsyncClient):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    discovery = await client.get("/api/v1/public/tenants/kothrud-arena")
    ground = discovery.json()["grounds"][0]
    target_date = date.today() + timedelta(days=2)
    local_timezone = ZoneInfo(discovery.json()["tenant"]["timezone"])
    start = datetime.combine(target_date, time(6), tzinfo=local_timezone)
    end = datetime.combine(target_date, time(23), tzinfo=local_timezone)

    update = await client.patch(
        f"/api/v1/owner/grounds/{ground['id']}",
        headers=headers,
        json={"price_mode": "DAILY", "daily_rate": 4000},
    )
    assert update.status_code == 200
    assert update.json()["price_mode"] == "DAILY"
    assert update.json()["daily_rate"] == 4000.0

    discovery = await client.get("/api/v1/public/tenants/kothrud-arena")
    pricing = discovery.json()["grounds"][0]["pricing_rules"][0]
    assert pricing["price_mode"] == "DAILY"
    assert pricing["daily_rate"] == 4000.0

    quote_body = {
        "tenant_id": discovery.json()["tenant"]["id"],
        "ground_id": ground["id"],
        "part_ids": [],
        "start_time": start.isoformat(),
        "end_time": end.isoformat(),
    }
    quote = await client.post("/api/v1/bookings/quote", json=quote_body)
    assert quote.status_code == 200
    assert quote.json()["price_mode"] == "DAILY"
    assert quote.json()["days"] == 1
    assert quote.json()["total_amount"] == 8000.0

    partial_quote = await client.post(
        "/api/v1/bookings/quote",
        json={
            **quote_body,
            "end_time": (start + timedelta(hours=1)).isoformat(),
        },
    )
    assert partial_quote.status_code == 400
    assert partial_quote.json()["detail"]["code"] == "daily_booking_requires_full_day"

    booking = await client.post(
        "/api/v1/public/bookings/self-book",
        json={
            "tenant_id": discovery.json()["tenant"]["id"],
            "venue_id": ground["venue_id"],
            "ground_id": ground["id"],
            "start_time": start.isoformat(),
            "end_time": end.isoformat(),
            "customer_name": "Daily Player",
            "customer_phone": "9988776611",
            "source": "WEB",
        },
    )
    assert booking.status_code == 201
    assert booking.json()["final_amount"] == quote.json()["total_amount"]

