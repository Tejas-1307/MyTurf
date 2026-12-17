import asyncio
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.celery_app import celery_app
from app.core.config import get_settings
from app.core.tenant_context import set_bypass_rls, set_tenant_context
from app.models.bookings import Booking, BookingPart


async def _expire_booking_holds() -> int:
    now = datetime.now(timezone.utc)
    expired_count = 0
    engine = create_async_engine(get_settings().DATABASE_URL, poolclass=NullPool)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with session_factory() as db:
            async with db.begin():
                await set_bypass_rls(db, True)
                bookings = (
                    await db.execute(
                        select(Booking)
                        .where(
                            Booking.status == "PENDING",
                            Booking.hold_expires_at.is_not(None),
                            Booking.hold_expires_at <= now,
                        )
                        .with_for_update(skip_locked=True)
                    )
                ).scalars().all()
                for candidate in bookings:
                    await set_bypass_rls(db, False)
                    await set_tenant_context(db, candidate.tenant_id)
                    booking = (
                        await db.execute(
                            select(Booking)
                            .where(Booking.id == candidate.id, Booking.status == "PENDING")
                            .with_for_update()
                        )
                    ).scalar_one_or_none()
                    if not booking or not booking.hold_expires_at:
                        continue
                    hold_expiry = booking.hold_expires_at
                    if hold_expiry.tzinfo is None:
                        hold_expiry = hold_expiry.replace(tzinfo=timezone.utc)
                    if hold_expiry > now:
                        continue

                    booking.status = "EXPIRED"
                    parts = (
                        await db.execute(
                            select(BookingPart).where(BookingPart.booking_id == booking.id)
                        )
                    ).scalars().all()
                    for part in parts:
                        part.is_active = False
                    expired_count += 1
                    await set_bypass_rls(db, True)
    finally:
        await engine.dispose()
    return expired_count


@celery_app.task(name="app.tasks.booking_holds.expire_booking_holds")
def expire_booking_holds() -> int:
    return asyncio.run(_expire_booking_holds())
