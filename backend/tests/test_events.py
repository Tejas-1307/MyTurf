import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_events_organizations_enquiries_and_multi_day_booking(client: AsyncClient):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    grounds = (await client.get("/api/v1/owner/grounds", headers=headers)).json()
    ground_id = grounds[0]["id"]

    # 1. Create Organization
    org_res = await client.post(
        "/api/v1/owner/events/organizations",
        headers=headers,
        json={
            "name": "ABC Technologies",
            "org_type": "Corporate",
            "contact_person": "Rohan Kulkarni",
            "phone": "9876543210",
        },
    )
    assert org_res.status_code == 201
    org_id = org_res.json()["id"]

    # 2. Create Event Enquiry (does NOT count as confirmed revenue)
    enq_res = await client.post(
        "/api/v1/owner/events/enquiries",
        headers=headers,
        json={
            "organization_id": org_id,
            "title": "Annual Cricket Cup",
            "contact_name": "Rohan Kulkarni",
            "contact_phone": "9876543210",
            "preferred_date": "2026-12-26",
            "estimated_budget": 30000,
        },
    )
    assert enq_res.status_code == 201

    ov1 = (await client.get("/api/v1/owner/events/overview", headers=headers)).json()
    assert ov1["summary"]["total_enquiries"] == 1
    assert ov1["summary"]["confirmed_events"] == 0
    assert ov1["summary"]["event_revenue"] == 0.0

    # 3. Book 2-day Event (Dec 26–27) -> atomically creates 2 calendar reservations
    book_res = await client.post(
        "/api/v1/owner/events/book",
        headers=headers,
        json={
            "organization_id": org_id,
            "name": "ABC Annual Sports Cup",
            "event_type": "Corporate Tournament",
            "ground_ids": [ground_id],
            "start_date": "2026-12-26",
            "end_date": "2026-12-27",
            "daily_start_time": "09:00:00",
            "daily_end_time": "17:00:00",
            "quoted_amount": 30000,
            "amount_collected": 15000,
        },
    )
    assert book_res.status_code == 201
    assert book_res.json()["reservations_created"] == 2

    # 4. Overlapping booking on Dec 26 must fail with 409
    conflict_res = await client.post(
        "/api/v1/owner/events/book",
        headers=headers,
        json={
            "name": "Conflicting Event",
            "ground_ids": [ground_id],
            "start_date": "2026-12-26",
            "end_date": "2026-12-26",
            "daily_start_time": "12:00:00",
            "daily_end_time": "14:00:00",
        },
    )
    assert conflict_res.status_code == 409
