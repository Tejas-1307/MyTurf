from datetime import datetime, timedelta, timezone
import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_qr_generation_revocation_and_self_booking(client: AsyncClient):
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    grounds = (await client.get("/api/v1/owner/grounds", headers=headers)).json()
    ground_id = grounds[0]["id"]
    price = await client.post(
        "/api/v1/owner/pricing",
        headers=headers,
        json={"ground_id": ground_id, "hourly_rate": 500},
    )
    assert price.status_code == 201

    # 1. Generate Ground-level QR
    qr_res = await client.post(
        "/api/v1/owner/qr-codes",
        headers=headers,
        json={"ground_id": ground_id, "title": "Scan to Book Ground A"},
    )
    assert qr_res.status_code == 201
    qr_id = qr_res.json()["id"]
    token = qr_res.json()["token"]

    # 2. Public QR resolution
    pub = await client.get(f"/api/v1/public/qr/{token}")
    assert pub.status_code == 200
    assert pub.json()["qr"]["preselected_ground_id"] == ground_id
    assert pub.json()["grounds"][0]["parts"]
    assert "sports" in pub.json()["grounds"][0]
    assert pub.json()["tenant"]["primary_brand_color"].startswith("#")
    assert pub.json()["tenant"]["labels"]["ground"] == "Pitch"
    tenant_id = pub.json()["tenant"]["id"]
    venue_id = pub.json()["venues"][0]["id"]

    # 3. Customer self-books via QR
    start = datetime(2026, 12, 22, 13, 30, tzinfo=timezone.utc)
    book_res = await client.post(
        "/api/v1/public/bookings/self-book",
        json={
            "tenant_id": tenant_id,
            "venue_id": venue_id,
            "ground_id": ground_id,
            "part_ids": [],
            "start_time": start.isoformat(),
            "end_time": (start + timedelta(hours=1)).isoformat(),
            "customer_name": "Siddharth Joshi",
            "customer_phone": "9988776655",
            "source": "QR",
        },
    )
    assert book_res.status_code == 201
    assert book_res.json()["status"] == "CONFIRMED"
    assert book_res.json()["final_amount"] == 1000.0

    # 4. Deactivate QR -> public resolution must return 404
    tog = await client.post(f"/api/v1/owner/qr-codes/{qr_id}/toggle", headers=headers)
    assert tog.status_code == 200
    assert tog.json()["is_active"] is False

    pub_revoked = await client.get(f"/api/v1/public/qr/{token}")
    assert pub_revoked.status_code == 404
