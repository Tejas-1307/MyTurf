import pytest


@pytest.mark.asyncio
async def test_update_ground_and_pricing(client):
    overview_before = await client.get("/api/v1/owner/venues/overview")
    assert overview_before.status_code == 200
    grounds = overview_before.json()["grounds"]
    assert len(grounds) >= 1
    ground_id = grounds[0]["id"]

    res = await client.patch(
        f"/api/v1/owner/grounds/{ground_id}",
        json={
            "name": "Ground A Pro",
            "surface_type": "Box Cricket / Football",
            "parts_count": 3,
            "hourly_rate": 1500,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["name"] == "Ground A Pro"
    assert data["surface_type"] == "Box Cricket / Football"
    assert data["parts_count"] == 3
    assert data["hourly_rate"] == 1500.0

    overview_after = await client.get("/api/v1/owner/venues/overview")
    assert overview_after.status_code == 200
    updated = next(g for g in overview_after.json()["grounds"] if g["id"] == ground_id)
    assert updated["name"] == "Ground A Pro"
    assert updated["hourly_rate"] == 1500.0
