import uuid
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def set_tenant_context(session: AsyncSession, tenant_id: uuid.UUID | None) -> None:
    """
    Establish transaction-scoped tenant context for PostgreSQL Row-Level Security (RLS).
    Uses `set_config(..., is_local=true)` so the setting is automatically cleared at transaction end.
    """
    if session.bind and session.bind.dialect.name != "postgresql":
        return
    if tenant_id is None:
        await session.execute(text("SELECT set_config('app.current_tenant_id', '', true)"))
    else:
        await session.execute(
            text("SELECT set_config('app.current_tenant_id', :tid, true)"),
            {"tid": str(tenant_id)},
        )


async def set_bypass_rls(session: AsyncSession, bypass: bool = False) -> None:
    """
    Explicitly toggle audited Super Admin RLS bypass for the current transaction only.
    """
    if session.bind and session.bind.dialect.name != "postgresql":
        return
    val = "on" if bypass else "off"
    await session.execute(
        text("SELECT set_config('app.bypass_rls', :val, true)"),
        {"val": val},
    )
