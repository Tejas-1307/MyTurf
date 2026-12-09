from pydantic import BaseModel, EmailStr
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentContext, get_current_context
from app.core.exceptions import UnauthorizedException
from app.core.security import create_access_token, verify_password
from app.models.identity import TenantMembership, User

router = APIRouter(prefix="/auth", tags=["Authentication"])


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


@router.post("/login", response_model=TokenResponse)
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    user = (await db.execute(select(User).where(User.email == body.email))).scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        raise UnauthorizedException("Invalid email or password")
    if not user.is_active:
        raise UnauthorizedException("Account is suspended")

    membership = (
        await db.execute(
            select(TenantMembership).where(
                TenantMembership.user_id == user.id, TenantMembership.is_active.is_(True)
            )
        )
    ).scalars().first()

    tenant_id = membership.tenant_id if membership else None
    token = create_access_token(
        subject=user.id,
        tenant_id=tenant_id,
        is_super_admin=user.is_super_admin,
    )
    return TokenResponse(
        access_token=token,
        tenant_id=str(tenant_id) if tenant_id else None,
        preferred_language=user.preferred_language,
    )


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
