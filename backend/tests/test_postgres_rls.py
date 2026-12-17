import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.tenant_context import set_tenant_context, set_user_context
from app.models.bookings import Booking, Customer
from app.models.identity import User
from app.models.operations import Ground, Venue
from app.models.tenant import Tenant

_DATABASE_URL = os.getenv("TEST_RLS_DATABASE_URL")
pytestmark = pytest.mark.skipif(
    not _DATABASE_URL,
    reason="Set TEST_RLS_DATABASE_URL to a migrated PostgreSQL database using the app role",
)


@pytest.mark.asyncio
async def test_app_role_rls_and_player_reads_are_narrow_and_read_only():
    engine = create_async_engine(_DATABASE_URL)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with session_factory() as session:
            role = (
                await session.execute(
                    text(
                        "SELECT r.rolsuper, r.rolbypassrls, "
                        "pg_get_userbyid(c.relowner) = current_user AS owns_venues, "
                        "c.relrowsecurity, c.relforcerowsecurity "
                        "FROM pg_roles AS r JOIN pg_class AS c ON c.relname = 'venues' "
                        "JOIN pg_namespace AS n ON n.oid = c.relnamespace "
                        "WHERE r.rolname = current_user AND n.nspname = 'public'"
                    )
                )
            ).one()
            await session.rollback()
            assert role.rolsuper is False
            assert role.rolbypassrls is False
            assert role.owns_venues is False
            assert role.relrowsecurity is True
            assert role.relforcerowsecurity is True

            transaction = await session.begin()
            try:
                tenant_one = Tenant(name="RLS One", slug=f"rls-one-{uuid.uuid4().hex}")
                tenant_two = Tenant(name="RLS Two", slug=f"rls-two-{uuid.uuid4().hex}")
                player = User(
                    email=f"rls-player-{uuid.uuid4().hex}@example.com",
                    full_name="RLS Player",
                )
                other_player = User(
                    email=f"rls-other-{uuid.uuid4().hex}@example.com",
                    full_name="Other Player",
                )
                session.add_all([tenant_one, tenant_two, player, other_player])
                await session.flush()

                for tenant, customers in (
                    (tenant_one, [player, other_player]),
                    (tenant_two, [player]),
                ):
                    await set_tenant_context(session, tenant.id)
                    venue = Venue(tenant_id=tenant.id, name=f"{tenant.name} Venue")
                    session.add(venue)
                    await session.flush()
                    ground = Ground(
                        tenant_id=tenant.id,
                        venue_id=venue.id,
                        name="Ground",
                        parts_count=1,
                    )
                    session.add(ground)
                    await session.flush()
                    for customer_user in customers:
                        customer = Customer(
                            tenant_id=tenant.id,
                            user_id=customer_user.id,
                            name=customer_user.full_name,
                            phone=f"+1{uuid.uuid4().int % 10**10:010d}",
                        )
                        session.add(customer)
                        await session.flush()
                        booking = Booking(
                            tenant_id=tenant.id,
                            venue_id=venue.id,
                            ground_id=ground.id,
                            customer_id=customer.id,
                            start_time=datetime.now(timezone.utc) + timedelta(days=1),
                            end_time=datetime.now(timezone.utc) + timedelta(days=1, hours=1),
                        )
                        session.add(booking)
                await session.flush()

                await set_tenant_context(session, None)
                await set_user_context(session, player.id)
                visible_bookings = (
                    await session.execute(text("SELECT id, customer_id FROM bookings"))
                ).all()
                assert len(visible_bookings) == 2
                visible_customers = (
                    await session.execute(
                        text("SELECT id FROM customers WHERE user_id = :user_id"),
                        {"user_id": player.id},
                    )
                ).all()
                assert len(visible_customers) == 2
                updated = await session.execute(
                    text("UPDATE customers SET name = 'changed' WHERE user_id = :user_id"),
                    {"user_id": player.id},
                )
                assert updated.rowcount == 0
            finally:
                await transaction.rollback()
    finally:
        await engine.dispose()
