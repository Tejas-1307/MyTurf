from datetime import date, time
import uuid
from sqlalchemy import JSON, Boolean, Date, ForeignKey, Integer, Numeric, String, Text, Time, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column
from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin


class Organization(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "organizations"
    __table_args__ = (UniqueConstraint("tenant_id", "name", name="uq_tenant_org_name"),)

    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    org_type: Mapped[str] = mapped_column(String(64), default="Corporate", nullable=False)
    contact_person: Mapped[str] = mapped_column(String(150), nullable=False)
    phone: Mapped[str] = mapped_column(String(32), nullable=False)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    gstin: Mapped[str | None] = mapped_column(String(32), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class EventEnquiry(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "event_enquiries"

    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("organizations.id"), nullable=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), default="Corporate Tournament", nullable=False)
    contact_name: Mapped[str] = mapped_column(String(150), nullable=False)
    contact_phone: Mapped[str] = mapped_column(String(32), nullable=False)
    preferred_date: Mapped[date] = mapped_column(Date, nullable=False)
    expected_participants: Mapped[int | None] = mapped_column(Integer, nullable=True)
    estimated_budget: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    source: Mapped[str] = mapped_column(String(32), default="Phone Call", nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="NEW", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class EventBooking(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Master record linking multi-ground & multi-day bookings for corporate/tournament events."""
    __tablename__ = "event_bookings"

    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("organizations.id"), nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), default="Corporate Tournament", nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    daily_start_time: Mapped[time] = mapped_column(Time, nullable=False)
    daily_end_time: Mapped[time] = mapped_column(Time, nullable=False)
    ground_ids: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    quoted_amount: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    amount_collected: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="CONFIRMED", nullable=False)
