from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import pytest
from httpx import AsyncClient

from app.core.config import get_settings


@pytest.mark.asyncio
async def test_hold_webhook_idempotency_and_tournament_priority(client: AsyncClient):
    settings = get_settings()

    # 1. Public tenant discovery
    pub = await client.get("/api/v1/public/tenants/kothrud-arena")
    assert pub.status_code == 200
    tenant_id = pub.json()["tenant"]["id"]
    venue_id = pub.json()["venues"][0]["id"]
    ground_id = pub.json()["grounds"][0]["id"]

    # 2. Owner sets pricing (₹600/hr/part)
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    await client.post("/api/v1/owner/pricing", headers=headers, json={"ground_id": ground_id, "hourly_rate": 600})

    # 3. Customer requests quote & creates 10-min hold
    start = datetime(2026, 12, 15, 10, 0, tzinfo=timezone.utc)
    end = start + timedelta(hours=1)
    quote = await client.post(
        "/api/v1/bookings/quote",
        json={"tenant_id": tenant_id, "ground_id": ground_id, "part_ids": [], "start_time": start.isoformat(), "end_time": end.isoformat()},
    )
    assert quote.status_code == 200
    assert quote.json()["total_amount"] == 1200.0

    hold = await client.post(
        "/api/v1/bookings/hold",
        json={
            "tenant_id": tenant_id,
            "venue_id": venue_id,
            "ground_id": ground_id,
            "part_ids": [],
            "start_time": start.isoformat(),
            "end_time": end.isoformat(),
        },
    )
    assert hold.status_code == 201
    booking_id = hold.json()["booking_id"]
    assert hold.json()["status"] == "PENDING"

    # 4. Verified Razorpay webhook confirms booking & ignores duplicate
    body = json.dumps({"event_id": "evt_rzp_001", "event": "payment.captured", "booking_id": booking_id}).encode()
    sig = hmac.new(settings.SECRET_KEY.encode(), body, hashlib.sha256).hexdigest()

    wh1 = await client.post("/api/v1/payments/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": sig})
    assert wh1.status_code == 200
    assert wh1.json()["status"] == "processed"

    wh2 = await client.post("/api/v1/payments/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": sig})
    assert wh2.status_code == 200
    assert wh2.json()["status"] == "duplicate_ignored"

    # 5. Player wins over tournaments: publishing a conflicting tournament must fail with 409
    t_res = await client.post(
        "/api/v1/owner/tournaments",
        headers=headers,
        json={
            "name": "Pune Winter Cup",
            "venue_id": venue_id,
            "ground_id": ground_id,
            "start_date": "2026-12-15",
            "end_date": "2026-12-15",
            "daily_start_time": "09:00:00",
            "daily_end_time": "12:00:00",
        },
    )
    assert t_res.status_code == 201
    pub_t = await client.post(f"/api/v1/owner/tournaments/{t_res.json()['id']}/publish", headers=headers)
    assert pub_t.status_code == 409
