from typing import Any

import httpx

from app.core.config import Settings, get_settings


class PaymentGatewayError(Exception):
    pass


class PaymentGatewayNotConfigured(PaymentGatewayError):
    pass


class RazorpayRouteGateway:
    api_base = "https://api.razorpay.com"

    def __init__(
        self,
        config: Settings | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        self.config = config or get_settings()
        self.transport = transport

    @property
    def configured(self) -> bool:
        return bool(self.config.RAZORPAY_KEY_ID and self.config.RAZORPAY_KEY_SECRET)

    @property
    def ready_for_payments(self) -> bool:
        try:
            self.key_id
            self.webhook_secret()
        except PaymentGatewayNotConfigured:
            return False
        return True

    @property
    def key_id(self) -> str:
        self._require_configured()
        if self.config.RAZORPAY_MODE not in {"test", "live"}:
            raise PaymentGatewayNotConfigured("RAZORPAY_MODE must be test or live.")
        is_test_key = self.config.RAZORPAY_KEY_ID.startswith("rzp_test_")
        if (self.config.RAZORPAY_MODE == "test") != is_test_key:
            raise PaymentGatewayNotConfigured("Razorpay key mode does not match RAZORPAY_MODE.")
        return self.config.RAZORPAY_KEY_ID

    def webhook_secret(self) -> str:
        secret = self.config.RAZORPAY_WEBHOOK_SECRET
        if not secret:
            raise PaymentGatewayNotConfigured("Razorpay webhook secret is not configured.")
        return secret

    async def create_linked_account(
        self, payload: dict[str, Any], idempotency_key: str
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/v2/accounts",
            json=payload,
            headers={"Idempotency-Key": idempotency_key},
        )

    async def fetch_linked_account(self, account_id: str) -> dict[str, Any]:
        return await self._request("GET", f"/v2/accounts/{account_id}")

    async def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        account_id: str,
        receipt: str,
        booking_id: str,
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            "/v1/orders",
            json={
                "amount": amount_paise,
                "currency": currency,
                "receipt": receipt,
                "partial_payment": False,
                "transfers": [
                    {
                        "account": account_id,
                        "amount": amount_paise,
                        "currency": currency,
                        "notes": {"booking_id": booking_id},
                        "linked_account_notes": ["booking_id"],
                        "on_hold": False,
                    }
                ],
            },
        )

    async def refund_payment(
        self, payment_id: str, amount_paise: int
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            f"/v1/payments/{payment_id}/refund",
            json={"amount": amount_paise, "reverse_all": True},
        )

    async def _request(
        self,
        method: str,
        path: str,
        *,
        json: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        key_id = self.key_id
        timeout = httpx.Timeout(self.config.RAZORPAY_API_TIMEOUT_SECONDS)
        try:
            async with httpx.AsyncClient(
                base_url=self.api_base,
                auth=(key_id, self.config.RAZORPAY_KEY_SECRET),
                timeout=timeout,
                transport=self.transport,
            ) as client:
                response = await client.request(method, path, json=json, headers=headers)
        except httpx.TimeoutException as exc:
            raise PaymentGatewayError("Razorpay request timed out.") from exc
        except httpx.RequestError as exc:
            raise PaymentGatewayError("Razorpay could not be reached.") from exc

        try:
            body = response.json()
        except ValueError as exc:
            raise PaymentGatewayError("Razorpay returned an invalid response.") from exc
        if not isinstance(body, dict):
            raise PaymentGatewayError("Razorpay returned an invalid response.")
        if not response.is_success:
            provider_error = body.get("error", {})
            message = provider_error.get("description")
            if not isinstance(message, str) or not message:
                message = "Razorpay rejected the request."
            raise PaymentGatewayError(message[:300])
        return body

    def _require_configured(self) -> None:
        if not self.config.RAZORPAY_KEY_ID or not self.config.RAZORPAY_KEY_SECRET:
            raise PaymentGatewayNotConfigured(
                "Online payments are not configured. Contact the venue or try pay-at-venue."
            )


def get_razorpay_gateway() -> RazorpayRouteGateway:
    return RazorpayRouteGateway()
