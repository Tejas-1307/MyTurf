from datetime import datetime, timedelta, timezone
import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_calendar_events_reschedule_and_block(client: AsyncClient):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    venues = (await client.get("/api/v1/venues", headers=headers)).json()
    venue_id = venues[0]["id"]
    grounds = (await client.get("/api/v1/owner/grounds", headers=headers)).json()
    ground_id = grounds[0]["id"]

    # 1. Create booking at 10:00
    d = datetime(2026, 12, 20, 10, 0, tzinfo=timezone.utc)
    b1 = await client.post(
        "/api/v1/owner/bookings",
        headers=headers,
        json={
            "venue_id": venue_id,
            "ground_id": ground_id,
            "part_ids": [],
            "start_time": d.isoformat(),
            "end_time": (d + timedelta(hours=1)).isoformat(),
            "booking_type": "WALKIN",
        },
    )
    assert b1.status_code == 201
    booking_id = b1.json()["id"]

    # 2. Block 12:00-13:00
    blk = await client.post(
        "/api/v1/owner/calendar/blocks",
        headers=headers,
        json={
            "venue_id": venue_id,
            "ground_id": ground_id,
            "part_ids": [],
            "start_time": (d + timedelta(hours=2)).isoformat(),
            "end_time": (d + timedelta(hours=3)).isoformat(),
            "reason": "Turf cleaning",
        },
    )
    assert blk.status_code == 201

    # 3. Rescheduling booking into blocked 12:00-13:00 must fail with 409
    res_conflict = await client.post(
        f"/api/v1/owner/calendar/bookings/{booking_id}/reschedule",
        headers=headers,
        json={
            "start_time": (d + timedelta(hours=2)).isoformat(),
            "end_time": (d + timedelta(hours=3)).isoformat(),
        },
    )
    assert res_conflict.status_code == 409

    # 4. Rescheduling into free 14:00-15:00 succeeds
    res_ok = await client.post(
        f"/api/v1/owner/calendar/bookings/{booking_id}/reschedule",
        headers=headers,
        json={
            "start_time": (d + timedelta(hours=4)).isoformat(),
            "end_time": (d + timedelta(hours=5)).isoformat(),
        },
    )
    assert res_ok.status_code == 200

    # 5. Fetch calendar events
    ev = await client.get(
        "/api/v1/owner/calendar/events?start_date=2026-12-20&end_date=2026-12-20",
        headers=headers,
    )
    assert ev.status_code == 200
    assert len(ev.json()) == 2

    # 6. Check-in & Complete booking
    ci = await client.post(f"/api/v1/owner/bookings/{booking_id}/check-in", headers=headers)
    assert ci.status_code == 200
    assert ci.json()["status"] == "CHECKED_IN"

    comp = await client.post(f"/api/v1/owner/bookings/{booking_id}/complete", headers=headers)
    assert comp.status_code == 200
    assert comp.json()["status"] == "COMPLETED"

    # 7. Calendar Intelligence Snapshot & Empty Slot Opportunities
    intel = await client.get(
        "/api/v1/owner/calendar/intelligence?target_date=2026-12-20",
        headers=headers,
    )
    assert intel.status_code == 200
    assert intel.json()["snapshot"]["total_bookings"] == 1
    assert len(intel.json()["empty_slot_opportunities"]) > 0
