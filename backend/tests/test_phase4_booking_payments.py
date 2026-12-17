import hashlib
import hmac
import json
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.endpoints.bookings_public import get_razorpay_gateway
from app.core.config import Settings
from app.main import app
from app.models.bookings import Booking, BookingPart, BookingPayment, BookingPaymentOrder
from app.models.operations import Venue
from app.models.tenant import Tenant
from app.services.razorpay_gateway import RazorpayRouteGateway


class FakeRouteGateway:
    key_id = "rzp_test_myturf"
    ready_for_payments = True
    config = SimpleNamespace(RAZORPAY_MODE="test")

    def __init__(self):
        self.order_request = None
        self.refund_requests = []
        self.linked_account_request = None

    def webhook_secret(self):
        return "webhook-secret"

    async def create_order(self, **kwargs):
        self.order_request = kwargs
        return {
            "id": "order_myturf_test",
            "amount": kwargs["amount_paise"],
            "currency": kwargs["currency"],
        }

    async def refund_payment(self, payment_id, amount_paise):
        self.refund_requests.append((payment_id, amount_paise))
        return {"id": "rfnd_myturf_test", "status": "processed"}

    async def create_linked_account(self, payload, idempotency_key):
        self.linked_account_request = payload
        return {
            "id": "acc_myturf_test",
            "status": "created",
            "product_config": {
                "activation_status": "activated",
                "active_configuration": {
                    "settlement_accounts": [
                        {
                            "verification_status": "verified",
                            "bank_account": {"account_number": "XXXXXXXX1234"},
                        }
                    ]
                },
            },
        }

    async def fetch_linked_account(self, account_id):
        return {}


def _signed_webhook(event: dict) -> tuple[bytes, str]:
    body = json.dumps(event, separators=(",", ":")).encode()
    signature = hmac.new(b"webhook-secret", body, hashlib.sha256).hexdigest()
    return body, signature


async def _create_checkout(
    client: AsyncClient,
    db_session: AsyncSession,
    gateway: FakeRouteGateway,
) -> tuple[dict, datetime]:
    tenant = (
        await db_session.execute(select(Tenant).where(Tenant.slug == "kothrud-arena"))
    ).scalar_one()
    tenant.settings = {
        **tenant.settings,
        "razorpay_route": {
            "linked_account_id": "acc_myturf_test",
            "payout_status": "READY",
        },
    }

    discovery = await client.get("/api/v1/public/tenants/kothrud-arena")
    assert discovery.status_code == 200
    venue_id = discovery.json()["venues"][0]["id"]
    ground_id = discovery.json()["grounds"][0]["id"]
    tenant_id = discovery.json()["tenant"]["id"]

    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    pricing = await client.post(
        "/api/v1/owner/pricing",
        headers=headers,
        json={"ground_id": ground_id, "hourly_rate": 600},
    )
    assert pricing.status_code in {200, 201}

    start_local = (datetime.now(ZoneInfo("Asia/Kolkata")) + timedelta(days=2)).replace(
        hour=10, minute=0, second=0, microsecond=0
    )
    end_local = start_local + timedelta(hours=1)
    start_utc = start_local.astimezone(timezone.utc)
    response = await client.post(
        "/api/v1/public/bookings/checkout",
        json={
            "tenant_id": tenant_id,
            "venue_id": venue_id,
            "ground_id": ground_id,
            "part_ids": [],
            "sport_id": None,
            "start_time": start_utc.isoformat(),
            "end_time": end_local.astimezone(timezone.utc).isoformat(),
            "customer_name": "Test Player",
            "customer_phone": "9876543210",
            "customer_email": "player@example.com",
            "source": "DIRECT_LINK",
            "idempotency_key": str(uuid.uuid4()),
        },
    )
    assert response.status_code == 201, response.text
    assert gateway.order_request is not None
    assert gateway.order_request["account_id"] == "acc_myturf_test"
    assert gateway.order_request["amount_paise"] == response.json()["amount_paise"]
    return response.json(), start_utc


def _payment_captured_event(order_id: str, amount: int, event_id: str) -> dict:
    return {
        "id": event_id,
        "event": "payment.captured",
        "payload": {
            "payment": {
                "entity": {
                    "id": "pay_myturf_test",
                    "order_id": order_id,
                    "amount": amount,
                    "currency": "INR",
                    "status": "captured",
                    "captured": True,
                }
            }
        },
    }


@pytest.mark.asyncio
async def test_verified_webhook_confirms_and_deduplicates_payment(
    client: AsyncClient,
    db_session: AsyncSession,
):
    gateway = FakeRouteGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    checkout, _ = await _create_checkout(client, db_session, gateway)

    event = _payment_captured_event(
        checkout["provider_order_id"],
        checkout["amount_paise"],
        "evt_myturf_captured",
    )
    body, signature = _signed_webhook(event)
    invalid = await client.post(
        "/api/v1/payments/webhooks/razorpay",
        content=body,
        headers={"X-Razorpay-Signature": "invalid"},
    )
    assert invalid.status_code == 400
    mismatch_event = _payment_captured_event(
        checkout["provider_order_id"],
        checkout["amount_paise"] + 100,
        "evt_myturf_amount_mismatch",
    )
    mismatch_body, mismatch_signature = _signed_webhook(mismatch_event)
    mismatch = await client.post(
        "/api/v1/payments/webhooks/razorpay",
        content=mismatch_body,
        headers={"X-Razorpay-Signature": mismatch_signature},
    )
    assert mismatch.status_code == 200
    assert mismatch.json()["status"] == "payment_validation_failed"

    response = await client.post(
        "/api/v1/payments/webhooks/razorpay",
        content=body,
        headers={"X-Razorpay-Signature": signature},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "processed"

    duplicate = await client.post(
        "/api/v1/payments/webhooks/razorpay",
        content=body,
        headers={"X-Razorpay-Signature": signature},
    )
    assert duplicate.status_code == 200
    assert duplicate.json()["status"] == "duplicate_ignored"

    booking = await db_session.get(Booking, uuid.UUID(checkout["booking_id"]))
    payment_order = (
        await db_session.execute(
            select(BookingPaymentOrder).where(
                BookingPaymentOrder.provider_order_id == checkout["provider_order_id"]
            )
        )
    ).scalar_one()
    payment = (
        await db_session.execute(
            select(BookingPayment).where(BookingPayment.booking_id == booking.id)
        )
    ).scalar_one()
    assert booking.status == "CONFIRMED"
    assert booking.payment_status == "PAID"
    assert payment_order.status == "PAID"
    assert payment.status == "PAID"
    assert payment_order.provider_payment_id == "pay_myturf_test"
    public_status = await client.get(
        f"/api/v1/public/payments/status/{checkout['public_status_token']}"
    )
    assert public_status.status_code == 200
    assert public_status.json()["payment_status"] == "PAID"
    assert public_status.json()["booking_status"] == "CONFIRMED"


@pytest.mark.asyncio
async def test_late_payment_is_refunded_when_slot_has_been_rebooked(
    client: AsyncClient,
    db_session: AsyncSession,
):
    gateway = FakeRouteGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    checkout, _ = await _create_checkout(client, db_session, gateway)
    booking = await db_session.get(Booking, uuid.UUID(checkout["booking_id"]))
    original_parts = (
        await db_session.execute(
            select(BookingPart).where(BookingPart.booking_id == booking.id)
        )
    ).scalars().all()
    for part in original_parts:
        part.is_active = False
    booking.status = "EXPIRED"

    venue = await db_session.get(Venue, booking.venue_id)
    replacement = Booking(
        tenant_id=booking.tenant_id,
        venue_id=venue.id,
        ground_id=booking.ground_id,
        status="CONFIRMED",
        payment_status="UNPAID",
        start_time=booking.start_time,
        end_time=booking.end_time,
        original_price=booking.original_price,
        final_amount=booking.final_amount,
    )
    db_session.add(replacement)
    await db_session.flush()
    for part in original_parts:
        db_session.add(
            BookingPart(
                tenant_id=booking.tenant_id,
                booking_id=replacement.id,
                ground_part_id=part.ground_part_id,
                start_time=part.start_time,
                end_time=part.end_time,
                is_active=True,
            )
        )
    await db_session.flush()

    body, signature = _signed_webhook(
        _payment_captured_event(
            checkout["provider_order_id"],
            checkout["amount_paise"],
            "evt_myturf_late",
        )
    )
    response = await client.post(
        "/api/v1/payments/webhooks/razorpay",
        content=body,
        headers={"X-Razorpay-Signature": signature},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "refunded"
    assert gateway.refund_requests == [("pay_myturf_test", checkout["amount_paise"])]
    assert booking.status == "EXPIRED"
    assert booking.payment_status == "REFUNDED"
    assert (
        await db_session.execute(
            select(BookingPaymentOrder.status).where(
                BookingPaymentOrder.provider_order_id == checkout["provider_order_id"]
            )
        )
    ).scalar_one() == "REFUNDED"
    assert (
        await db_session.execute(
            select(BookingPayment.status).where(BookingPayment.booking_id == booking.id)
        )
    ).scalar_one() == "REFUNDED"


@pytest.mark.asyncio
async def test_route_onboarding_does_not_store_raw_bank_or_pan_data(
    client: AsyncClient,
    db_session: AsyncSession,
):
    gateway = FakeRouteGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "owner@kothrud-arena.in", "password": "TurfOS@2026"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    response = await client.post(
        "/api/v1/owner/payments/route/onboard",
        headers=headers,
        json={
            "legal_business_name": "Kothrud Arena Private Limited",
            "business_type": "private_limited",
            "email": "payments@example.com",
            "phone": "+919876543210",
            "account_holder_name": "Kothrud Arena",
            "account_number": "123456789012",
            "ifsc": "HDFC0001234",
            "pan": "ABCDE1234F",
            "terms_accepted": True,
        },
    )
    assert response.status_code == 201, response.text
    assert gateway.linked_account_request["settlement_accounts"][0]["bank_account"][
        "account_number"
    ] == "123456789012"

    tenant = (
        await db_session.execute(select(Tenant).where(Tenant.slug == "kothrud-arena"))
    ).scalar_one()
    stored_route = tenant.settings["razorpay_route"]
    assert stored_route["account_last4"] == "1234"
    assert "account_number" not in str(stored_route)
    assert "ifsc" not in str(stored_route).lower()
    assert "ABCDE1234F" not in str(tenant.settings)


@pytest.mark.asyncio
async def test_route_order_transfers_the_exact_booking_amount():
    captured_requests = []

    async def respond(request: httpx.Request) -> httpx.Response:
        captured_requests.append(json.loads(request.content))
        if request.url.path.endswith("/refund"):
            return httpx.Response(200, json={"id": "rfnd_route_test"})
        return httpx.Response(
            200,
            json={"id": "order_route_test", "amount": 12500, "currency": "INR"},
        )

    config = Settings(
        RAZORPAY_MODE="test",
        RAZORPAY_KEY_ID="rzp_test_key",
        RAZORPAY_KEY_SECRET="test-secret",
        RAZORPAY_WEBHOOK_SECRET="webhook-secret",
    )
    gateway = RazorpayRouteGateway(config, transport=httpx.MockTransport(respond))
    result = await gateway.create_order(
        amount_paise=12500,
        currency="INR",
        account_id="acc_route_test",
        receipt="MT123",
        booking_id="booking-123",
    )
    await gateway.refund_payment("pay_route_test", 12500)
    assert result["id"] == "order_route_test"
    assert captured_requests[0]["amount"] == 12500
    assert captured_requests[0]["transfers"][0]["account"] == "acc_route_test"
    assert captured_requests[0]["transfers"][0]["amount"] == 12500
    assert captured_requests[1] == {"amount": 12500, "reverse_all": True}
