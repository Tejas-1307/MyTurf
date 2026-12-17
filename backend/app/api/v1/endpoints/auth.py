import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.deps import CurrentContext, get_current_context
from app.core.exceptions import TurfOSException, UnauthorizedException
from app.core.redis_client import get_redis_client
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_refresh_token,
    hash_token,
    verify_password,
)
from app.core.tenant_context import set_user_context
from app.models.auth_tokens import OTPChallenge, RefreshToken
from app.models.identity import TenantMembership, User
from app.services.auth_rate_limit import OTPRateLimiter
from app.services.email_service import EmailDeliveryError, send_login_otp

router = APIRouter(prefix="/auth", tags=["Authentication"])
settings = get_settings()
REFRESH_COOKIE_NAME = "turfos_refresh_token"
REFRESH_COOKIE_PATH = "/api/v1/auth"


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    tenant_id: str | None = None
    preferred_language: str = "en"


class LanguageUpdateRequest(BaseModel):
    language: str


class OTPRequest(BaseModel):
    email: EmailStr


class OTPVerifyRequest(BaseModel):
    email: EmailStr
    code: str = Field(pattern=r"^\d{6}$")
    full_name: str | None = Field(default=None, min_length=1, max_length=200)
    phone: str | None = Field(
        default=None,
        min_length=7,
        max_length=32,
        pattern=r"^\+?[0-9][0-9 ()-]{5,30}$",
    )


def _otp_digest(email: str, code: str) -> str:
    return hmac.new(
        settings.SECRET_KEY.encode(),
        f"{email}:{code}".encode(),
        hashlib.sha256,
    ).hexdigest()


async def get_otp_rate_limiter() -> OTPRateLimiter:
    return OTPRateLimiter(get_redis_client())


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
        httponly=True,
        secure=not settings.DEBUG,
        samesite="lax",
        path=REFRESH_COOKIE_PATH,
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        httponly=True,
        secure=not settings.DEBUG,
        samesite="lax",
        path=REFRESH_COOKIE_PATH,
    )


@router.post("/login", response_model=TokenResponse)
async def login(
    body: LoginRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    user = (await db.execute(select(User).where(User.email == body.email))).scalar_one_or_none()
    if not user or not user.password_hash or not verify_password(body.password, user.password_hash):
        raise UnauthorizedException("Invalid email or password")
    if not user.is_active:
        raise UnauthorizedException("Account is suspended")

    await set_user_context(db, user.id)
    membership = (
        (
            await db.execute(
                select(TenantMembership).where(
                    TenantMembership.user_id == user.id, TenantMembership.is_active.is_(True)
                )
            )
        )
        .scalars()
        .first()
    )

    tenant_id = membership.tenant_id if membership else None
    if tenant_id is None and not user.is_super_admin:
        raise UnauthorizedException("Use email OTP to sign in as a player")
    token = create_access_token(
        subject=user.id,
        tenant_id=tenant_id,
        is_super_admin=user.is_super_admin,
    )
    refresh_token = create_refresh_token(subject=user.id, tenant_id=tenant_id)
    now = datetime.now(timezone.utc)
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hash_token(refresh_token),
            family_id=uuid.uuid4(),
            expires_at=now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
        )
    )
    await db.flush()
    _set_refresh_cookie(response, refresh_token)
    return TokenResponse(
        access_token=token,
        tenant_id=str(tenant_id) if tenant_id else None,
        preferred_language=user.preferred_language,
    )


@router.post("/otp/request", status_code=202)
async def request_email_otp(
    body: OTPRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    limiter: OTPRateLimiter = Depends(get_otp_rate_limiter),
):
    email = str(body.email).strip().lower()
    await limiter.check_request(email, _client_ip(request))

    code = f"{secrets.randbelow(1_000_000):06d}"
    now = datetime.now(timezone.utc)
    await db.execute(
        update(OTPChallenge)
        .where(OTPChallenge.email == email, OTPChallenge.is_used.is_(False))
        .values(is_used=True)
    )
    challenge = OTPChallenge(
        email=email,
        otp_hash=_otp_digest(email, code),
        expires_at=now + timedelta(minutes=settings.OTP_EXPIRE_MINUTES),
    )
    db.add(challenge)
    await db.commit()

    try:
        await send_login_otp(email, code, settings.OTP_EXPIRE_MINUTES)
    except EmailDeliveryError as exc:
        challenge.is_used = True
        await db.commit()
        raise TurfOSException(
            503, "Unable to deliver sign-in code; email service is unavailable", "email_unavailable"
        ) from exc

    return {"status": "If the address can receive email, a sign-in code has been sent"}


@router.post("/otp/verify", response_model=TokenResponse)
async def verify_email_otp(
    body: OTPVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    limiter: OTPRateLimiter = Depends(get_otp_rate_limiter),
):
    email = str(body.email).strip().lower()
    await limiter.check_verification(email, _client_ip(request))

    challenge = (
        (
            await db.execute(
                select(OTPChallenge)
                .where(OTPChallenge.email == email)
                .order_by(OTPChallenge.created_at.desc())
                .with_for_update()
            )
        )
        .scalars()
        .first()
    )
    if not challenge or challenge.is_used:
        raise UnauthorizedException("Invalid or expired sign-in code")

    now = datetime.now(timezone.utc)
    expires_at = challenge.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now or challenge.attempts >= settings.OTP_MAX_ATTEMPTS:
        challenge.is_used = True
        await db.commit()
        raise UnauthorizedException("Invalid or expired sign-in code")

    if not hmac.compare_digest(challenge.otp_hash, _otp_digest(email, body.code)):
        challenge.attempts += 1
        if challenge.attempts >= settings.OTP_MAX_ATTEMPTS:
            challenge.is_used = True
        await db.commit()
        raise UnauthorizedException("Invalid or expired sign-in code")

    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user and not user.is_active:
        challenge.is_used = True
        await db.commit()
        raise UnauthorizedException("Account is suspended")
    if not user:
        full_name = body.full_name.strip() if body.full_name else ""
        if not full_name:
            raise TurfOSException(
                422, "Full name is required for a new player profile", "profile_required"
            )
        user = User(
            email=email,
            full_name=full_name,
            phone=body.phone.strip() if body.phone else None,
            password_hash=None,
        )
        db.add(user)
        await db.flush()

    challenge.is_used = True
    token = create_access_token(user.id, principal_type="player")
    refresh_token = create_refresh_token(user.id, principal_type="player")
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hash_token(refresh_token),
            family_id=uuid.uuid4(),
            expires_at=now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
        )
    )
    _set_refresh_cookie(response, refresh_token)
    return TokenResponse(
        access_token=token,
        tenant_id=None,
        preferred_language=user.preferred_language,
    )


@router.post("/refresh", response_model=TokenResponse)
async def refresh_access_token(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    refresh_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if not refresh_token:
        raise UnauthorizedException("Missing refresh token")

    try:
        payload = decode_refresh_token(refresh_token)
        if payload.get("type") != "refresh":
            raise UnauthorizedException("Invalid refresh token")
        user_id = uuid.UUID(payload["sub"])
        tenant_id = uuid.UUID(payload["tenant_id"]) if payload.get("tenant_id") else None
        principal_type = payload.get("principal_type", "tenant")
        if principal_type not in {"tenant", "player"}:
            raise UnauthorizedException("Invalid refresh token principal")
    except (jwt.PyJWTError, KeyError, TypeError, ValueError) as exc:
        raise UnauthorizedException("Invalid or expired refresh token") from exc

    token_record = (
        await db.execute(
            select(RefreshToken)
            .where(RefreshToken.token_hash == hash_token(refresh_token))
            .with_for_update()
        )
    ).scalar_one_or_none()
    if not token_record:
        raise UnauthorizedException("Refresh token is not recognized")
    if token_record.is_revoked:
        await db.execute(
            update(RefreshToken)
            .where(RefreshToken.family_id == token_record.family_id)
            .values(is_revoked=True)
        )
        await db.commit()
        raise UnauthorizedException("Refresh token reuse detected")

    expires_at = token_record.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= datetime.now(timezone.utc) or token_record.user_id != user_id:
        raise UnauthorizedException("Refresh token is expired or invalid")

    user = await db.get(User, user_id)
    if not user or not user.is_active:
        raise UnauthorizedException("User account is inactive or missing")
    if principal_type == "player":
        if tenant_id is not None:
            raise UnauthorizedException("Invalid player refresh token")
    elif tenant_id is not None:
        await set_user_context(db, user_id)
        membership = (
            await db.execute(
                select(TenantMembership).where(
                    TenantMembership.user_id == user_id,
                    TenantMembership.tenant_id == tenant_id,
                    TenantMembership.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        if not membership:
            raise UnauthorizedException("User no longer has access to this tenant")
    elif not user.is_super_admin:
        raise UnauthorizedException("No active tenant selected")

    token_record.is_revoked = True
    new_refresh_token = create_refresh_token(
        subject=user_id, tenant_id=tenant_id, principal_type=principal_type
    )
    now = datetime.now(timezone.utc)
    db.add(
        RefreshToken(
            user_id=user_id,
            token_hash=hash_token(new_refresh_token),
            family_id=token_record.family_id,
            expires_at=now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
        )
    )
    await db.flush()
    _set_refresh_cookie(response, new_refresh_token)
    return TokenResponse(
        access_token=create_access_token(
            subject=user_id,
            tenant_id=tenant_id,
            is_super_admin=user.is_super_admin and principal_type == "tenant",
            principal_type=principal_type,
        ),
        tenant_id=str(tenant_id) if tenant_id else None,
        preferred_language=user.preferred_language,
    )


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    refresh_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if refresh_token:
        token_record = (
            await db.execute(
                select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token))
            )
        ).scalar_one_or_none()
        if token_record and not token_record.is_revoked:
            token_record.is_revoked = True

    _clear_refresh_cookie(response)
    return {"status": "logged_out"}


@router.patch("/language")
async def update_user_language(
    body: LanguageUpdateRequest,
    ctx: CurrentContext = Depends(get_current_context),
    db: AsyncSession = Depends(get_db),
):
    lang = body.language.strip().lower()[:2]
    if lang not in ("en", "mr", "hi"):
        lang = "en"
    ctx.user.preferred_language = lang
    await db.commit()
    return {"preferred_language": lang}


@router.get("/me")
async def me(ctx: CurrentContext = Depends(get_current_context)):
    return {
        "id": str(ctx.user.id),
        "email": ctx.user.email,
        "full_name": ctx.user.full_name,
        "preferred_language": ctx.user.preferred_language,
        "is_super_admin": ctx.user.is_super_admin,
        "tenant_id": str(ctx.tenant_id) if ctx.tenant_id else None,
        "permissions": sorted(ctx.permissions),
    }
