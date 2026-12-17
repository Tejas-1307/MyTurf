from datetime import datetime, timezone
import uuid
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import TurfOSException
from app.models.bookings import Booking, BookingPart, BookingPayment
from app.models.operations import GroundPart
from app.services.pricing_service import calculate_booking_price


async def create_booking_with_conflict_check(
    db: AsyncSession,
    *,
    tenant_id: uuid.UUID,
    venue_id: uuid.UUID,
    ground_id: uuid.UUID,
    part_ids: list[uuid.UUID],
    customer_id: uuid.UUID | None,
    sport_id: uuid.UUID | None,
    start_time: datetime,
    end_time: datetime,
    booking_type: str,
    discount_amount: float = 0.0,
    amount_received: float = 0.0,
    payment_method: str = "CASH",
    notes: str | None = None,
    created_by_user_id: uuid.UUID | None = None,
) -> Booking:
    """
    Centralized booking creation with overlap prevention and server-side price computation.
    """
    if end_time <= start_time:
        raise TurfOSException(400, "End time must be after start time", "invalid_time_range")

    if len(set(part_ids)) != len(part_ids):
        raise TurfOSException(400, "Ground parts must be unique", "duplicate_parts")

    if not part_ids:
        # Whole-ground booking: select all active parts of the ground
        parts = (
            await db.execute(
                select(GroundPart.id).where(
                    GroundPart.tenant_id == tenant_id,
                    GroundPart.ground_id == ground_id,
                    GroundPart.is_active.is_(True),
                )
            )
        ).scalars().all()
        part_ids = list(parts)
        if not part_ids:
            raise TurfOSException(400, "No active ground parts found", "no_ground_parts")

    valid_part_ids = set(
        (
            await db.execute(
                select(GroundPart.id).where(
                    GroundPart.tenant_id == tenant_id,
                    GroundPart.ground_id == ground_id,
                    GroundPart.id.in_(part_ids),
                    GroundPart.is_active.is_(True),
                )
            )
        ).scalars().all()
    )
    if valid_part_ids != set(part_ids):
        raise TurfOSException(400, "Invalid ground part selection", "invalid_parts")

    # Overlap check against active booking_parts
    conflict = (
        await db.execute(
            select(BookingPart).where(
                BookingPart.tenant_id == tenant_id,
                BookingPart.ground_part_id.in_(part_ids),
                BookingPart.is_active.is_(True),
                and_(BookingPart.start_time < end_time, BookingPart.end_time > start_time),
                or_(
                    and_(
                        Booking.status == "PENDING",
                        or_(
                            Booking.hold_expires_at.is_(None),
                            Booking.hold_expires_at >= datetime.now(timezone.utc),
                        ),
                    ),
                    Booking.status.notin_(("PENDING", "CANCELLED", "EXPIRED")),
                ),
            )
            .join(Booking, Booking.id == BookingPart.booking_id)
        )
    ).scalars().first()
    if conflict:
        raise TurfOSException(
            409,
            "Sorry, this slot has just been booked. Please select another available time.",
            "slot_conflict",
        )

    if booking_type == "BLOCK":
        original_price = 0.0
    else:
        price = await calculate_booking_price(
            db,
            tenant_id=tenant_id,
            ground_id=ground_id,
            sport_id=sport_id,
            part_count=len(part_ids),
            start_time=start_time,
            end_time=end_time,
            currency="INR",
            require_pricing=booking_type in ("ONLINE", "QR", "DIRECT_LINK", "WEB", "MOBILE"),
        )
        original_price = price.total_amount
    final_amount = max(0.0, round(original_price - discount_amount, 2))

    payment_status = "UNPAID"
    if amount_received >= final_amount and final_amount > 0:
        payment_status = "PAID"
    elif amount_received > 0:
        payment_status = "PARTIALLY_PAID"

    booking = Booking(
        tenant_id=tenant_id,
        venue_id=venue_id,
        ground_id=ground_id,
        customer_id=customer_id,
        sport_id=sport_id,
        booking_type=booking_type,
        status="CONFIRMED",
        payment_status=payment_status,
        start_time=start_time,
        end_time=end_time,
        original_price=original_price,
        discount_amount=discount_amount,
        final_amount=final_amount,
        notes=notes,
        created_by_user_id=created_by_user_id,
    )
    db.add(booking)
    await db.flush()

    for pid in part_ids:
        db.add(
            BookingPart(
                tenant_id=tenant_id,
                booking_id=booking.id,
                ground_part_id=pid,
                start_time=start_time,
                end_time=end_time,
                is_active=True,
            )
        )

    if amount_received > 0:
        db.add(
            BookingPayment(
                tenant_id=tenant_id,
                booking_id=booking.id,
                amount=amount_received,
                method=payment_method,
                status="PAID",
                recorded_by_user_id=created_by_user_id,
            )
        )

    await db.flush()
    return booking
