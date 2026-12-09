from datetime import datetime, timedelta, timezone
import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_owner_command_center_metrics(client: AsyncClient):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    venues = (await client.get("/api/v1/venues", headers=headers)).json()
    venue_id = venues[0]["id"]
    grounds = (await client.get("/api/v1/owner/grounds", headers=headers)).json()
    ground_id = grounds[0]["id"]

    await client.post("/api/v1/owner/pricing", headers=headers, json={"ground_id": ground_id, "hourly_rate": 500})

    now = datetime.now(timezone.utc)
    start = now + timedelta(hours=1)
    end = start + timedelta(hours=1)

    await client.post(
        "/api/v1/owner/bookings",
        headers=headers,
        json={
            "venue_id": venue_id,
            "ground_id": ground_id,
            "part_ids": [],
            "start_time": start.isoformat(),
            "end_time": end.isoformat(),
            "booking_type": "WALKIN",
            "amount_received": 400,
            "payment_method": "CASH",
        },
    )

    cc = await client.get(
        f"/api/v1/owner/dashboard/command-center?start_date={now.date().isoformat()}&end_date={now.date().isoformat()}",
        headers=headers,
    )
    assert cc.status_code == 200
    data = cc.json()
    assert data["summary"]["gross_booking_value"] == 1000.0
    assert data["summary"]["cash_collected"] == 400.0
    assert data["summary"]["pending_collection"] == 600.0
    assert data["summary"]["pending_bookings_count"] == 1
    assert len(data["action_center"]) == 1
    assert len(data["operations"]) == 1
