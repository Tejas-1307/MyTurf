import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.identity import User
from app.models.saas import TenantSubscription


@pytest.mark.asyncio
async def test_super_admin_onboarding_and_price_protection(client: AsyncClient, db_session: AsyncSession):
    # Create a Super Admin in test DB
    admin = User(
        email="superadmin@turfos.in",
        full_name="TurfOS Admin",
        password_hash=hash_password("SuperSecure@2026"),
        is_super_admin=True,
        is_active=True,
    )
    db_session.add(admin)
    await db_session.commit()

    # 1. Ordinary tenant owner cannot access Super Admin routes
    owner_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    owner_token = owner_login.json()["access_token"]
    forbidden_res = await client.get(
        "/api/v1/super-admin/dashboard",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert forbidden_res.status_code == 403

    # 2. Super Admin logs in
    admin_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "superadmin@turfos.in", "password": "SuperSecure@2026"},
    )
    assert admin_login.status_code == 200
    admin_token = admin_login.json()["access_token"]
    headers = {"Authorization": f"Bearer {admin_token}"}

    # 3. Create a Plan
    plan_res = await client.post(
        "/api/v1/super-admin/plans",
        headers=headers,
        json={
            "code": "PRO",
            "name": "Pro Plan",
            "monthly_price": 2000,
            "annual_price": 20000,
            "limits": {"venues": 3, "grounds": 10},
        },
    )
    assert plan_res.status_code == 201
    plan_id = plan_res.json()["id"]

    # 4. Onboard a new business
    onboard_res = await client.post(
        "/api/v1/super-admin/businesses",
        headers=headers,
        json={
            "business_name": "Wakad Turf Club",
            "slug": "wakad-turf",
            "owner_name": "Amit Patil",
            "owner_email": "amit@wakadturf.in",
            "owner_password": "Password@123",
            "plan_id": plan_id,
            "billing_cycle": "MONTHLY",
            "trial_days": 14,
        },
    )
    assert onboard_res.status_code == 201
    tenant_id = onboard_res.json()["id"]

    # Duplicate slug is rejected
    dup_res = await client.post(
        "/api/v1/super-admin/businesses",
        headers=headers,
        json={
            "business_name": "Wakad Turf 2",
            "slug": "wakad-turf",
            "owner_name": "Amit Patil",
            "owner_email": "amit2@wakadturf.in",
            "owner_password": "Password@123",
            "plan_id": plan_id,
        },
    )
    assert dup_res.status_code == 409

    # 5. Suspend & reactivate business + verify audit logs
    sus_res = await client.post(
        f"/api/v1/super-admin/businesses/{tenant_id}/suspend",
        headers=headers,
        json={"reason": "Non-payment"},
    )
    assert sus_res.status_code == 200
    assert sus_res.json()["status"] == "suspended"

    act_res = await client.post(
        f"/api/v1/super-admin/businesses/{tenant_id}/activate",
        headers=headers,
    )
    assert act_res.status_code == 200
    assert act_res.json()["status"] == "active"

    logs_res = await client.get("/api/v1/super-admin/audit-logs", headers=headers)
    assert logs_res.status_code == 200
    actions = [l["action"] for l in logs_res.json()]
    assert "business.onboarded" in actions
    assert "business.suspended" in actions
    assert "business.activated" in actions
