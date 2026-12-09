import pytest


@pytest.mark.asyncio
async def test_language_preference_and_localized_csv_export(client):
    # Login or use dev context & switch user preferred language
    lang_res = await client.patch("/api/v1/auth/language", json={"language": "mr"})
    assert lang_res.status_code == 200
    assert lang_res.json()["preferred_language"] == "mr"

    me_res = await client.get("/api/v1/auth/me")
    assert me_res.status_code == 200
    assert me_res.json()["preferred_language"] == "mr"

    # Switch to Hindi and verify persistence
    lang_hi = await client.patch("/api/v1/auth/language", json={"language": "hi"})
    assert lang_hi.status_code == 200
    assert lang_hi.json()["preferred_language"] == "hi"

    # Reset back to English default
    lang_en = await client.patch("/api/v1/auth/language", json={"language": "en"})
    assert lang_en.status_code == 200
    assert lang_en.json()["preferred_language"] == "en"

    # Verify localized CSV export headers with UTF-8 BOM for Marathi & Hindi
    csv_mr = await client.get("/api/v1/owner/reports/export?lang=mr")
    assert csv_mr.status_code == 200
    text_mr = csv_mr.content.decode("utf-8-sig")
    assert "बुकिंग आयडी" in text_mr

    csv_hi = await client.get("/api/v1/owner/reports/export?lang=hi")
    assert csv_hi.status_code == 200
    text_hi = csv_hi.content.decode("utf-8-sig")
    assert "बुकिंग आईडी" in text_hi

    # Verify Devanagari business/customer input stores cleanly via API
    cust_res = await client.post(
        "/api/v1/owner/customers",
        json={"name": "राहुल देशमुख", "phone": "9876543219"},
    )
    assert cust_res.status_code == 201
    assert cust_res.json()["name"] == "राहुल देशमुख"
