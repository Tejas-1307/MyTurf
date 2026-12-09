import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_membership_plan_and_recurring_booking_generation(client: AsyncClient):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    grounds = (await client.get("/api/v1/owner/grounds", headers=headers)).json()
    ground_id = grounds[0]["id"]

    # 1. Create a 1-month Saturday membership plan
    plan_res = await client.post(
        "/api/v1/owner/memberships/plans",
        headers=headers,
        json={
            "name": "Saturday Cricket Pass",
            "ground_id": ground_id,
            "duration_months": 1,
            "weekdays": [5],
            "start_time": "19:00:00",
            "end_time": "21:00:00",
            "price": 4000,
        },
    )
    assert plan_res.status_code == 201
    plan_id = plan_res.json()["id"]

    # 2. Assign membership -> automatically generates recurring bookings
    assign_res = await client.post(
        "/api/v1/owner/memberships/assign",
        headers=headers,
        json={
            "plan_id": plan_id,
            "customer_name": "Rahul Patil",
            "customer_phone": "9876543210",
            "start_date": "2026-12-12",
        },
    )
    assert assign_res.status_code == 201
    assert assign_res.json()["sessions_created"] >= 4

    # 3. Assigning a second overlapping membership on the same slot must fail with 409
    dup_res = await client.post(
        "/api/v1/owner/memberships/assign",
        headers=headers,
        json={
            "plan_id": plan_id,
            "customer_name": "Amit Kulkarni",
            "customer_phone": "9123456789",
            "start_date": "2026-12-12",
        },
    )
    assert dup_res.status_code == 409
