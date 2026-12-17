import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tenant import Tenant


@pytest.mark.asyncio
async def test_public_directory_lists_active_turfs_with_public_summary(client: AsyncClient):
    response = await client.get("/api/v1/public/tenants")

    assert response.status_code == 200
    tenants = response.json()["tenants"]
    assert [tenant["slug"] for tenant in tenants] == [
        "baner-sports",
        "kothrud-arena",
        "viman-kickoff",
    ]
    assert all(tenant["city"] == "Pune" for tenant in tenants)
    assert all(tenant["venue_count"] == 1 and tenant["ground_count"] == 1 for tenant in tenants)
    assert len({tenant["primary_brand_color"] for tenant in tenants}) == 3
    assert {tenant["labels"]["ground"] for tenant in tenants} == {"Pitch", "Court", "Field"}
    assert all("settings" not in tenant for tenant in tenants)


@pytest.mark.asyncio
async def test_public_site_resolves_subdomain_and_filters_brand_config(
    client: AsyncClient,
    db_session: AsyncSession,
):
    tenant = (
        await db_session.execute(
            select(Tenant).where(Tenant.slug == "kothrud-arena")
        )
    ).scalar_one()
    tenant.settings = {
        **tenant.settings,
        "logo_url": "//unsafe.example/logo.png",
        "public_site": {
            "subdomain": "kothrud-arena",
            "labels": {"ground": "Pitch", "private_note": "not public"},
            "features": {"memberships": True, "unknown": True},
        },
    }
    await db_session.commit()

    response = await client.get(
        "/api/v1/public/site",
        headers={"X-Forwarded-Host": "kothrud-arena.localhost:5173"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["tenant"]["slug"] == "kothrud-arena"
    assert data["tenant"]["labels"] == {"ground": "Pitch"}
    assert data["tenant"]["features"]["memberships"] is True
    assert "unknown" not in data["tenant"]["features"]
    assert data["tenant"]["logo_url"] == ""


@pytest.mark.asyncio
async def test_public_site_does_not_resolve_unknown_host(client: AsyncClient):
    response = await client.get(
        "/api/v1/public/site",
        headers={"X-Forwarded-Host": "not-a-turf.localhost"},
    )

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_certificate_domain_check_allows_only_public_turf_hosts(client: AsyncClient):
    allowed = await client.get(
        "/api/v1/public/domain-check",
        params={"domain": "kothrud-arena.localhost"},
    )
    denied = await client.get(
        "/api/v1/public/domain-check",
        params={"domain": "not-a-turf.localhost"},
    )

    assert allowed.status_code == 200
    assert allowed.json() == {"allowed": True}
    assert denied.status_code == 404


@pytest.mark.asyncio
async def test_cors_allows_local_tenant_subdomains(client: AsyncClient):
    response = await client.options(
        "/api/v1/public/site",
        headers={
            "Origin": "http://kothrud-arena.localhost:5173",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "x-forwarded-host",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://kothrud-arena.localhost:5173"
