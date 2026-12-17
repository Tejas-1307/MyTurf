from types import SimpleNamespace

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints import auth as auth_endpoints
from app.core.exceptions import TurfOSException
from app.main import app
from app.models.auth_tokens import OTPChallenge
from app.models.bookings import Customer
from app.models.identity import User
from app.models.tenant import Tenant
from app.services import auth_rate_limit


class AllowOTPRateLimiter:
    async def check_request(self, email: str, ip_address: str) -> None:
        return None

    async def check_verification(self, email: str, ip_address: str) -> None:
        return None


@pytest.mark.asyncio
async def test_email_otp_creates_global_player_profile_and_rotates_refresh(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
):
    sent_codes: list[str] = []

    async def send_code(email: str, code: str, expires_in_minutes: int) -> None:
        sent_codes.append(code)

    async def allow_limiter() -> AllowOTPRateLimiter:
        return AllowOTPRateLimiter()

    monkeypatch.setattr(auth_endpoints, "send_login_otp", send_code)
    app.dependency_overrides[auth_endpoints.get_otp_rate_limiter] = allow_limiter

    requested = await client.post(
        "/api/v1/auth/otp/request", json={"email": "new-player@example.com"}
    )
    assert requested.status_code == 202
    assert len(sent_codes) == 1

    challenge = (
        await db_session.execute(
            select(OTPChallenge).where(OTPChallenge.email == "new-player@example.com")
        )
    ).scalar_one()
    assert challenge.otp_hash != sent_codes[0]
    assert challenge.expires_at is not None

    verified = await client.post(
        "/api/v1/auth/otp/verify",
        json={
            "email": "new-player@example.com",
            "code": sent_codes[0],
            "full_name": "New Player",
            "phone": "+919876543210",
        },
    )
    assert verified.status_code == 200
    assert verified.json()["tenant_id"] is None
    access_token = verified.json()["access_token"]
    profile = await client.get(
        "/api/v1/players/me", headers={"Authorization": f"Bearer {access_token}"}
    )
    assert profile.status_code == 200
    assert profile.json()["email"] == "new-player@example.com"
    assert profile.json()["full_name"] == "New Player"

    updated = await client.patch(
        "/api/v1/players/me",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"full_name": "Updated Player", "preferred_language": "mr"},
    )
    assert updated.status_code == 200
    assert updated.json()["full_name"] == "Updated Player"

    refreshed = await client.post("/api/v1/auth/refresh")
    assert refreshed.status_code == 200
    refreshed_profile = await client.get(
        "/api/v1/players/me",
        headers={"Authorization": f"Bearer {refreshed.json()['access_token']}"},
    )
    assert refreshed_profile.status_code == 200

    user = (
        await db_session.execute(select(User).where(User.email == "new-player@example.com"))
    ).scalar_one()
    assert user.password_hash is None
    assert challenge.is_used is True


@pytest.mark.asyncio
async def test_email_otp_limits_failed_attempts_and_consumes_code(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    code = "123456"

    async def send_code(email: str, sent_code: str, expires_in_minutes: int) -> None:
        assert sent_code == code

    async def allow_limiter() -> AllowOTPRateLimiter:
        return AllowOTPRateLimiter()

    monkeypatch.setattr(auth_endpoints.secrets, "randbelow", lambda upper_bound: int(code))
    monkeypatch.setattr(auth_endpoints, "send_login_otp", send_code)
    app.dependency_overrides[auth_endpoints.get_otp_rate_limiter] = allow_limiter
    requested = await client.post(
        "/api/v1/auth/otp/request", json={"email": "attempts@example.com"}
    )
    assert requested.status_code == 202

    for _ in range(5):
        response = await client.post(
            "/api/v1/auth/otp/verify",
            json={"email": "attempts@example.com", "code": "000000", "full_name": "Player"},
        )
        assert response.status_code == 401

    challenge = (
        await db_session.execute(
            select(OTPChallenge).where(OTPChallenge.email == "attempts@example.com")
        )
    ).scalar_one()
    assert challenge.attempts == 5
    assert challenge.is_used is True

    correct_after_lockout = await client.post(
        "/api/v1/auth/otp/verify",
        json={"email": "attempts@example.com", "code": code, "full_name": "Player"},
    )
    assert correct_after_lockout.status_code == 401


@pytest.mark.asyncio
async def test_expired_email_otp_cannot_be_used(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
):
    async def send_code(email: str, sent_code: str, expires_in_minutes: int) -> None:
        return None

    async def allow_limiter() -> AllowOTPRateLimiter:
        return AllowOTPRateLimiter()

    monkeypatch.setattr(auth_endpoints, "send_login_otp", send_code)
    app.dependency_overrides[auth_endpoints.get_otp_rate_limiter] = allow_limiter
    requested = await client.post("/api/v1/auth/otp/request", json={"email": "expired@example.com"})
    assert requested.status_code == 202
    challenge = (
        await db_session.execute(
            select(OTPChallenge).where(OTPChallenge.email == "expired@example.com")
        )
    ).scalar_one()
    challenge.expires_at = challenge.expires_at.replace(year=2000)
    await db_session.flush()

    verified = await client.post(
        "/api/v1/auth/otp/verify",
        json={"email": "expired@example.com", "code": "000000", "full_name": "Player"},
    )
    assert verified.status_code == 401
    assert challenge.is_used is True


@pytest.mark.asyncio
async def test_otp_email_failure_invalidates_challenge(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
):
    async def fail_send(email: str, code: str, expires_in_minutes: int) -> None:
        raise auth_endpoints.EmailDeliveryError("mail unavailable")

    async def allow_limiter() -> AllowOTPRateLimiter:
        return AllowOTPRateLimiter()

    monkeypatch.setattr(auth_endpoints, "send_login_otp", fail_send)
    app.dependency_overrides[auth_endpoints.get_otp_rate_limiter] = allow_limiter
    response = await client.post(
        "/api/v1/auth/otp/request", json={"email": "mail-failure@example.com"}
    )
    assert response.status_code == 503
    challenge = (
        await db_session.execute(
            select(OTPChallenge).where(OTPChallenge.email == "mail-failure@example.com")
        )
    ).scalar_one()
    assert challenge.is_used is True


@pytest.mark.asyncio
async def test_otp_rate_limiter_blocks_after_configured_limit(monkeypatch: pytest.MonkeyPatch):
    class FakeRedis:
        def __init__(self) -> None:
            self.counts: dict[str, int] = {}

        async def eval(self, script: str, num_keys: int, key: str, window: int) -> int:
            self.counts[key] = self.counts.get(key, 0) + 1
            return self.counts[key]

    fake_settings = SimpleNamespace(
        SECRET_KEY="test-secret",
        OTP_REQUESTS_PER_EMAIL=1,
        OTP_REQUESTS_PER_IP=10,
        OTP_VERIFICATIONS_PER_EMAIL=5,
        OTP_VERIFICATIONS_PER_IP=10,
        OTP_RATE_LIMIT_WINDOW_SECONDS=900,
    )
    monkeypatch.setattr(auth_rate_limit, "get_settings", lambda: fake_settings)
    limiter = auth_rate_limit.OTPRateLimiter(FakeRedis())
    await limiter.check_request("player@example.com", "127.0.0.1")
    with pytest.raises(TurfOSException) as error:
        await limiter.check_request("player@example.com", "127.0.0.1")
    assert error.value.status_code == 429


@pytest.mark.asyncio
async def test_one_global_player_can_have_customer_rows_in_multiple_tenants(
    db_session: AsyncSession,
):
    tenants = (
        (
            await db_session.execute(
                select(Tenant).where(Tenant.slug.in_(["kothrud-arena", "baner-sports"]))
            )
        )
        .scalars()
        .all()
    )
    player = User(
        email="multi-tenant-player@example.com",
        full_name="Multi Turf Player",
        password_hash=None,
    )
    db_session.add(player)
    await db_session.flush()
    db_session.add_all(
        [
            Customer(
                tenant_id=tenant.id,
                user_id=player.id,
                name=player.full_name,
                phone="9876543210",
            )
            for tenant in tenants
        ]
    )
    await db_session.flush()

    customer_rows = (
        (await db_session.execute(select(Customer).where(Customer.user_id == player.id)))
        .scalars()
        .all()
    )
    assert len(tenants) == 2
    assert len(customer_rows) == 2
    assert {row.tenant_id for row in customer_rows} == {tenant.id for tenant in tenants}
