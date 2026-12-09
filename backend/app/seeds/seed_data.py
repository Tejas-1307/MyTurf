import asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.core.security import hash_password
from app.models.identity import Permission, Role, RolePermission, TenantMembership, User
from app.models.operations import Ground, GroundPart, Venue
from app.models.tenant import Tenant


async def seed_database(db: AsyncSession) -> None:
    """Idempotently seed roles, permissions, and 3 independent test tenants."""
    existing = (await db.execute(select(Tenant))).scalars().first()
    existing_perm = (await db.execute(select(Permission))).scalars().first()
    if existing or existing_perm:
        return

    # 1. Permissions & Roles
    perm_codes = [
        "venues.read", "venues.write",
        "grounds.read", "grounds.write",
        "bookings.read", "bookings.write",
        "customers.read", "customers.write",
        "staff.read", "staff.write",
        "reports.read", "settings.write",
    ]
    perms = {code: Permission(code=code, description=code) for code in perm_codes}
    db.add_all(perms.values())
    await db.flush()

    owner_role = Role(code="TURF_OWNER", name="Turf Owner", description="Full business access")
    manager_role = Role(code="MANAGER", name="Manager", description="Daily operations")
    staff_role = Role(code="STAFF", name="Staff", description="Walk-in & check-ins")
    db.add_all([owner_role, manager_role, staff_role])
    await db.flush()

    for p in perms.values():
        db.add(RolePermission(role_id=owner_role.id, permission_id=p.id))
    for code in ["venues.read", "grounds.read", "bookings.read", "bookings.write", "customers.read"]:
        db.add(RolePermission(role_id=manager_role.id, permission_id=perms[code].id))
    for code in ["venues.read", "bookings.read", "bookings.write"]:
        db.add(RolePermission(role_id=staff_role.id, permission_id=perms[code].id))

    # 2. Three Independent Test Tenants (Pune, Maharashtra)
    tenants_data = [
        ("Kothrud Arena Turf", "kothrud-arena", "en"),
        ("Baner Sports Hub", "baner-sports", "mr"),
        ("Viman Nagar Kickoff", "viman-kickoff", "hi"),
    ]
    for name, slug, lang in tenants_data:
        tenant = Tenant(name=name, slug=slug, status="active", default_language=lang)
        db.add(tenant)
        await db.flush()

        owner = User(
            email=f"owner@{slug}.in",
            full_name=f"{name} Owner",
            password_hash=hash_password("TurfOS@2026"),
            preferred_language=lang,
        )
        db.add(owner)
        await db.flush()

        db.add(TenantMembership(tenant_id=tenant.id, user_id=owner.id, role_id=owner_role.id))

        venue = Venue(tenant_id=tenant.id, name=f"{name} - Main Venue", city="Pune")
        db.add(venue)
        await db.flush()

        ground = Ground(tenant_id=tenant.id, venue_id=venue.id, name="Ground A", surface_type="FIFA Pro Turf", parts_count=2)
        db.add(ground)
        await db.flush()

        db.add_all([
            GroundPart(tenant_id=tenant.id, ground_id=ground.id, name="Part 1", part_index=1),
            GroundPart(tenant_id=tenant.id, ground_id=ground.id, name="Part 2", part_index=2),
        ])

    await db.commit()


if __name__ == "__main__":
    async def _run():
        async with AsyncSessionLocal() as session:
            await seed_database(session)
    asyncio.run(_run())
