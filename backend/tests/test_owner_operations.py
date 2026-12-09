from datetime import datetime, timedelta, timezone
import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_owner_booking_conflict_and_financial_separation(client: AsyncClient):
    # Login as Kothrud Arena owner
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    # Get seeded venue & ground
    venues = (await client.get("/api/v1/venues", headers=headers)).json()
    venue_id = venues[0]["id"]
    grounds = (await client.get("/api/v1/owner/grounds", headers=headers)).json()
    ground_id = grounds[0]["id"]
    part1_id = grounds[0]["parts"][0]["id"]

    # Configure pricing: ₹1000/hr per part
    price_res = await client.post(
        "/api/v1/owner/pricing",
        headers=headers,
        json={"ground_id": ground_id, "hourly_rate": 1000},
    )
    assert price_res.status_code == 201

    # Create customer (and verify phone deduplication)
    cust1 = await client.post(
        "/api/v1/owner/customers",
        headers=headers,
        json={"name": "Rahul Deshmukh", "phone": "9876543210"},
    )
    assert cust1.status_code == 201
    cust_id = cust1.json()["id"]

    cust_dup = await client.post(
        "/api/v1/owner/customers",
        headers=headers,
        json={"name": "Rahul D", "phone": "9876543210"},
    )
    assert cust_dup.json()["reused"] is True
    assert cust_dup.json()["id"] == cust_id

    # Create 2-hour walk-in booking on Part 1 (₹2000 total, ₹500 collected)
    start = datetime(2026, 12, 10, 18, 0, tzinfo=timezone.utc)
    end = start + timedelta(hours=2)
    b1 = await client.post(
        "/api/v1/owner/bookings",
        headers=headers,
        json={
            "venue_id": venue_id,
            "ground_id": ground_id,
            "part_ids": [part1_id],
            "customer_id": cust_id,
            "start_time": start.isoformat(),
            "end_time": end.isoformat(),
            "booking_type": "WALKIN",
            "amount_received": 500,
            "payment_method": "UPI",
        },
    )
    assert b1.status_code == 201
    assert b1.json()["final_amount"] == 2000.0
    assert b1.json()["payment_status"] == "PARTIALLY_PAID"

    # Overlapping whole-ground booking must be rejected with 409
    b_conflict = await client.post(
        "/api/v1/owner/bookings",
        headers=headers,
        json={
            "venue_id": venue_id,
            "ground_id": ground_id,
            "part_ids": [],
            "start_time": (start + timedelta(minutes=30)).isoformat(),
            "end_time": (end + timedelta(minutes=30)).isoformat(),
            "booking_type": "WALKIN",
        },
    )
    assert b_conflict.status_code == 409

    # Dashboard must separate gross booking value (2000) from collected (500) and pending (1500)
    dash = (await client.get("/api/v1/owner/dashboard", headers=headers)).json()
    assert dash["revenue"]["gross_booking_value"] == 2000.0
    assert dash["revenue"]["amount_collected"] == 500.0
    assert dash["revenue"]["pending_collection"] == 1500.0
