import hashlib
import hmac

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import get_settings
from app.core.exceptions import TurfOSException

_INCREMENT_WITH_EXPIRY = """
local count = redis.call('INCR', KEYS[1])
if count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return count
"""


class OTPRateLimiter:
    def __init__(self, client: Redis):
        self.client = client
        self.settings = get_settings()

    async def check_request(self, email: str, ip_address: str) -> None:
        await self._check("request-email", email, self.settings.OTP_REQUESTS_PER_EMAIL)
        await self._check("request-ip", ip_address, self.settings.OTP_REQUESTS_PER_IP)

    async def check_verification(self, email: str, ip_address: str) -> None:
        await self._check("verify-email", email, self.settings.OTP_VERIFICATIONS_PER_EMAIL)
        await self._check("verify-ip", ip_address, self.settings.OTP_VERIFICATIONS_PER_IP)

    async def _check(self, scope: str, value: str, limit: int) -> None:
        digest = hmac.new(
            self.settings.SECRET_KEY.encode(),
            f"{scope}:{value}".encode(),
            hashlib.sha256,
        ).hexdigest()
        try:
            count = await self.client.eval(
                _INCREMENT_WITH_EXPIRY,
                1,
                f"auth-otp:{digest}",
                self.settings.OTP_RATE_LIMIT_WINDOW_SECONDS,
            )
        except RedisError as exc:
            raise TurfOSException(
                503, "Authentication rate limiting is unavailable", "auth_unavailable"
            ) from exc
        if int(count) > limit:
            raise TurfOSException(429, "Too many authentication attempts", "rate_limited")
