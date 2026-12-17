import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_refresh_cookie_rotates_and_rejects_reuse(client: AsyncClient):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    assert login.status_code == 200
    access_token = login.json()["access_token"]
    old_refresh_token = client.cookies.get("turfos_refresh_token")
    assert old_refresh_token
    assert "httponly" in login.headers["set-cookie"].lower()

    initial_me = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert initial_me.status_code == 200

    refresh = await client.post("/api/v1/auth/refresh")
    assert refresh.status_code == 200
    new_refresh_token = client.cookies.get("turfos_refresh_token")
    assert new_refresh_token and new_refresh_token != old_refresh_token

    me = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {refresh.json()['access_token']}"},
    )
    assert me.status_code == 200

    old_refresh_as_access = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {old_refresh_token}"},
    )
    assert old_refresh_as_access.status_code == 401

    refresh_cookie = next(
        cookie for cookie in client.cookies.jar if cookie.name == "turfos_refresh_token"
    )
    refresh_cookie.value = old_refresh_token
    replay = await client.post("/api/v1/auth/refresh")
    assert replay.status_code == 401

    refresh_cookie.value = new_refresh_token
    family_revoked = await client.post("/api/v1/auth/refresh")
    assert family_revoked.status_code == 401
