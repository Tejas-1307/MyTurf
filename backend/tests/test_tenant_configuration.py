import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.saas import AuditLog


@pytest.mark.asyncio
async def test_owner_settings_are_validated_merged_and_audited(
    client: AsyncClient, db_session: AsyncSession
):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    settings_response = await client.get("/api/v1/owner/settings", headers=headers)
    assert settings_response.status_code == 200
    assert settings_response.json()["booking"]["advance_booking_days"] == 30

    invalid_update = await client.put(
        "/api/v1/owner/settings",
        headers=headers,
        json={"section": "booking", "data": {"advance_booking_days": 0}},
    )
    assert invalid_update.status_code == 422

    valid_update = await client.put(
        "/api/v1/owner/settings",
        headers=headers,
        json={"section": "booking", "data": {"advance_booking_days": 45}},
    )
    assert valid_update.status_code == 200
    assert valid_update.json()["booking"]["advance_booking_days"] == 45
    assert valid_update.json()["booking"]["slot_duration_minutes"] == 60

    invalid_section = await client.put(
        "/api/v1/owner/settings",
        headers=headers,
        json={"section": "subscription", "data": {"status": "active"}},
    )
    assert invalid_section.status_code == 422

    audit_log = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.action == "settings.booking_updated")
        )
    ).scalar_one()
    assert audit_log.previous_value["advance_booking_days"] == 30
    assert audit_log.new_value["advance_booking_days"] == 45
