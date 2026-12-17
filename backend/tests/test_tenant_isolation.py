import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tenant import Tenant


@pytest.mark.asyncio
async def test_health_endpoint(client: AsyncClient):
    res = await client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_three_tenants_isolation(client: AsyncClient):
    # Login as Tenant A owner (Kothrud Arena)
    res_a = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    assert res_a.status_code == 200
    token_a = res_a.json()["access_token"]

    # Login as Tenant B owner (Baner Sports)
    res_b = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@baner-sports.in", "password": "TurfOS@2026"},
    )
    assert res_b.status_code == 200
    token_b = res_b.json()["access_token"]

    # Tenant A sees only Kothrud Arena venues
    venues_a = await client.get("/api/v1/venues", headers={"Authorization": f"Bearer {token_a}"})
    assert venues_a.status_code == 200
    names_a = [v["name"] for v in venues_a.json()]
    assert len(names_a) == 1
    assert "Kothrud Arena Turf" in names_a[0]
    assert "Baner Sports Hub" not in names_a[0]

    # Tenant B sees only Baner Sports venues
    venues_b = await client.get("/api/v1/venues", headers={"Authorization": f"Bearer {token_b}"})
    assert venues_b.status_code == 200
    names_b = [v["name"] for v in venues_b.json()]
    assert len(names_b) == 1
    assert "Baner Sports Hub" in names_b[0]
    assert "Kothrud Arena Turf" not in names_b[0]


@pytest.mark.asyncio
async def test_seeded_tenants_have_distinct_booking_configuration(
    client: AsyncClient, db_session: AsyncSession
):
    tenants = (
        (
            await db_session.execute(
                select(Tenant).where(
                    Tenant.slug.in_(["kothrud-arena", "baner-sports", "viman-kickoff"])
                )
            )
        )
        .scalars()
        .all()
    )
    bookings = [tenant.settings["booking"] for tenant in tenants]
    assert len(bookings) == 3
    assert len({settings["default_open_time"] for settings in bookings}) == 3
    assert len({settings["advance_booking_days"] for settings in bookings}) == 3
