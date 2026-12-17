import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.core.security import hash_password
from app.core.tenant_context import set_tenant_context
from app.models.identity import Permission, Role, RolePermission, TenantMembership, User
from app.models.operations import Ground, GroundPart, Venue
from app.models.tenant import Tenant

_PERMISSIONS = [
    "venues.read",
    "venues.write",
    "grounds.read",
    "grounds.write",
    "bookings.read",
    "bookings.write",
    "customers.read",
    "customers.write",
    "staff.read",
    "staff.write",
    "reports.read",
    "settings.write",
]

_TENANTS = [
    {
        "name": "Kothrud Arena Turf",
        "slug": "kothrud-arena",
        "language": "en",
        "hours": ("06:00", "23:00"),
        "advance_days": 30,
        "brand_color": "#2563EB",
        "tagline": "Play your best game",
        "ground_label": "Pitch",
        "cancellation_hours": 24,
        "parts": 2,
    },
    {
        "name": "Baner Sports Hub",
        "slug": "baner-sports",
        "language": "mr",
        "hours": ("05:30", "22:30"),
        "advance_days": 60,
        "brand_color": "#16A34A",
        "tagline": "Your community sports hub",
        "ground_label": "Court",
        "cancellation_hours": 12,
        "parts": 4,
    },
    {
        "name": "Viman Nagar Kickoff",
        "slug": "viman-kickoff",
        "language": "hi",
        "hours": ("07:00", "21:00"),
        "advance_days": 14,
        "brand_color": "#9333EA",
        "tagline": "Book a quick game near you",
        "ground_label": "Field",
        "cancellation_hours": 6,
        "parts": 1,
    },
]


async def _ensure_role(db: AsyncSession, code: str, name: str, description: str) -> Role:
    role = (await db.execute(select(Role).where(Role.code == code))).scalar_one_or_none()
    if role:
        return role
    role = Role(code=code, name=name, description=description)
    db.add(role)
    await db.flush()
    return role


async def seed_database(db: AsyncSession) -> None:
    """Idempotently seed permissions, roles and three distinct demo tenants."""
    permission_rows = (await db.execute(select(Permission))).scalars().all()
    permissions = {row.code: row for row in permission_rows}
    for code in _PERMISSIONS:
        if code not in permissions:
            permission = Permission(code=code, description=code)
            db.add(permission)
            permissions[code] = permission
    await db.flush()

    owner_role = await _ensure_role(db, "TURF_OWNER", "Turf Owner", "Full business access")
    manager_role = await _ensure_role(db, "MANAGER", "Manager", "Daily operations")
    staff_role = await _ensure_role(db, "STAFF", "Staff", "Walk-in & check-ins")
    grants = {
        owner_role.id: _PERMISSIONS,
        manager_role.id: [
            "venues.read",
            "grounds.read",
            "bookings.read",
            "bookings.write",
            "customers.read",
        ],
        staff_role.id: ["venues.read", "bookings.read", "bookings.write"],
    }
    for role_id, codes in grants.items():
        existing_pairs = set(
            (
                await db.execute(
                    select(RolePermission.permission_id).where(RolePermission.role_id == role_id)
                )
            )
            .scalars()
            .all()
        )
        for code in codes:
            permission_id = permissions[code].id
            if permission_id not in existing_pairs:
                db.add(RolePermission(role_id=role_id, permission_id=permission_id))

    for data in _TENANTS:
        tenant = (
            await db.execute(select(Tenant).where(Tenant.slug == data["slug"]))
        ).scalar_one_or_none()
        is_new_tenant = tenant is None
        if tenant is None:
            tenant = Tenant(
                name=data["name"],
                slug=data["slug"],
                status="active",
                default_language=data["language"],
            )
            db.add(tenant)
            await db.flush()

        if is_new_tenant or not tenant.settings:
            tenant.settings = {
                "display_name": data["name"],
                "tagline": data["tagline"],
                "primary_brand_color": data["brand_color"],
                "booking": {
                    "allow_self_booking": True,
                    "default_open_time": data["hours"][0],
                    "default_close_time": data["hours"][1],
                    "advance_booking_days": data["advance_days"],
                    "slot_duration_minutes": 60,
                    "require_owner_approval": False,
                },
                "cancellation": {
                    "free_cancellation_hours": data["cancellation_hours"],
                },
                "payments": {"allow_pay_at_venue": True},
            }
        tenant_settings = dict(tenant.settings or {})
        public_site = dict(tenant_settings.get("public_site") or {})
        public_site.setdefault("subdomain", data["slug"])
        public_site.setdefault("labels", {"ground": data["ground_label"]})
        public_site.setdefault(
            "features",
            {
                "memberships": False,
                "tournaments": False,
                "online_payments": False,
                "daily_pricing": False,
            },
        )
        tenant_settings["public_site"] = public_site
        tenant.settings = tenant_settings
        await db.flush()
        await set_tenant_context(db, tenant.id)

        owner_email = f"owner@{data['slug']}.in"
        owner = (
            await db.execute(select(User).where(User.email == owner_email))
        ).scalar_one_or_none()
        if owner is None:
            owner = User(
                email=owner_email,
                full_name=f"{data['name']} Owner",
                password_hash=hash_password("TurfOS@2026"),
                preferred_language=data["language"],
            )
            db.add(owner)
            await db.flush()
        membership = (
            await db.execute(
                select(TenantMembership).where(
                    TenantMembership.tenant_id == tenant.id,
                    TenantMembership.user_id == owner.id,
                )
            )
        ).scalar_one_or_none()
        if membership is None:
            db.add(
                TenantMembership(
                    tenant_id=tenant.id,
                    user_id=owner.id,
                    role_id=owner_role.id,
                )
            )

        venue = (
            await db.execute(
                select(Venue).where(
                    Venue.tenant_id == tenant.id,
                    Venue.name == f"{data['name']} - Main Venue",
                )
            )
        ).scalar_one_or_none()
        if venue is None:
            venue = Venue(
                tenant_id=tenant.id,
                name=f"{data['name']} - Main Venue",
                city="Pune",
            )
            db.add(venue)
            await db.flush()

        ground = (
            await db.execute(
                select(Ground).where(
                    Ground.tenant_id == tenant.id,
                    Ground.venue_id == venue.id,
                    Ground.name == "Ground A",
                )
            )
        ).scalar_one_or_none()
        if ground is None:
            ground = Ground(
                tenant_id=tenant.id,
                venue_id=venue.id,
                name="Ground A",
                surface_type="FIFA Pro Turf",
                parts_count=data["parts"],
            )
            db.add(ground)
            await db.flush()

        existing_parts = set(
            (
                await db.execute(
                    select(GroundPart.part_index).where(
                        GroundPart.tenant_id == tenant.id,
                        GroundPart.ground_id == ground.id,
                    )
                )
            )
            .scalars()
            .all()
        )
        for index in range(1, data["parts"] + 1):
            if index not in existing_parts:
                db.add(
                    GroundPart(
                        tenant_id=tenant.id,
                        ground_id=ground.id,
                        name=f"Part {index}",
                        part_index=index,
                    )
                )

    await db.commit()


if __name__ == "__main__":

    async def _run():
        async with AsyncSessionLocal() as session:
            await seed_database(session)

    asyncio.run(_run())
