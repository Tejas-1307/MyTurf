import uuid
from dataclasses import dataclass

import jwt
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import ForbiddenException, UnauthorizedException
from app.core.security import decode_access_token
from app.core.tenant_context import set_bypass_rls, set_tenant_context, set_user_context
from app.models.identity import Permission, RolePermission, TenantMembership, User

settings = get_settings()
bearer_scheme = HTTPBearer(auto_error=False)


@dataclass
class CurrentContext:
    user: User
    tenant_id: uuid.UUID | None
    permissions: set[str]


async def get_current_context(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> CurrentContext:
    if not credentials or credentials.credentials in ("", "null", "undefined"):
        if settings.DEBUG:
            # Development-only bypass when login is disabled locally
            await set_bypass_rls(db, True)
            membership = (
                (
                    await db.execute(
                        select(TenantMembership).where(TenantMembership.is_active.is_(True))
                    )
                )
                .scalars()
                .first()
            )
            if membership:
                user = await db.get(User, membership.user_id)
                if user:
                    perm_stmt = (
                        select(Permission.code)
                        .join(RolePermission, RolePermission.permission_id == Permission.id)
                        .where(RolePermission.role_id == membership.role_id)
                    )
                    permissions = set((await db.execute(perm_stmt)).scalars().all())
                    await set_bypass_rls(db, False)
                    await set_user_context(db, user.id)
                    await set_tenant_context(db, membership.tenant_id)
                    return CurrentContext(
                        user=user, tenant_id=membership.tenant_id, permissions=permissions
                    )
        raise UnauthorizedException("Missing bearer token")

    try:
        payload = decode_access_token(credentials.credentials)
    except jwt.PyJWTError:
        raise UnauthorizedException("Invalid or expired token")
    if payload.get("type") != "access":
        raise UnauthorizedException("Invalid token type")

    user_id_str = payload.get("sub")
    if not user_id_str:
        raise UnauthorizedException("Invalid token payload")

    user = await db.get(User, uuid.UUID(user_id_str))
    if not user or not user.is_active:
        raise UnauthorizedException("User account is inactive or missing")

    tenant_id_str = payload.get("tenant_id")
    tenant_id = uuid.UUID(tenant_id_str) if tenant_id_str else None
    permissions: set[str] = set()

    if payload.get("principal_type", "tenant") == "player":
        raise ForbiddenException("Player credentials cannot access tenant administration")

    if user.is_super_admin and tenant_id is None:
        await set_bypass_rls(db, True)
        return CurrentContext(user=user, tenant_id=None, permissions={"*"})

    if tenant_id is None:
        raise ForbiddenException("No active tenant selected")

    # Verify authorized membership in the database (never trust token alone)
    await set_user_context(db, user.id)
    await set_tenant_context(db, tenant_id)
    stmt = select(TenantMembership).where(
        TenantMembership.user_id == user.id,
        TenantMembership.tenant_id == tenant_id,
        TenantMembership.is_active.is_(True),
    )
    membership = (await db.execute(stmt)).scalar_one_or_none()
    if not membership:
        raise ForbiddenException("User does not have active membership in this tenant")

    # Load DB-managed permissions for the role
    perm_stmt = (
        select(Permission.code)
        .join(RolePermission, RolePermission.permission_id == Permission.id)
        .where(RolePermission.role_id == membership.role_id)
    )
    permissions = set((await db.execute(perm_stmt)).scalars().all())

    return CurrentContext(user=user, tenant_id=tenant_id, permissions=permissions)


async def get_current_player(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    if not credentials or credentials.credentials in ("", "null", "undefined"):
        raise UnauthorizedException("Missing bearer token")
    try:
        payload = decode_access_token(credentials.credentials)
        if payload.get("type") != "access" or payload.get("principal_type") != "player":
            raise UnauthorizedException("Player sign-in is required")
        user_id = uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, KeyError, TypeError, ValueError) as exc:
        raise UnauthorizedException("Invalid or expired player token") from exc

    user = await db.get(User, user_id)
    if not user or not user.is_active:
        raise UnauthorizedException("User account is inactive or missing")
    await set_user_context(db, user.id)
    return user


def require_super_admin():
    async def _checker(ctx: CurrentContext = Depends(get_current_context)) -> CurrentContext:
        if not ctx.user.is_super_admin:
            raise ForbiddenException("Super Admin access required")
        return ctx

    return _checker


def require_permission(permission_code: str):
    async def _checker(ctx: CurrentContext = Depends(get_current_context)) -> CurrentContext:
        if "*" in ctx.permissions or permission_code in ctx.permissions:
            return ctx
        raise ForbiddenException(f"Missing required permission: {permission_code}")

    return _checker
