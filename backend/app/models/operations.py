import uuid
from sqlalchemy import Boolean, ForeignKey, Integer, Numeric, String, Time, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin


class Venue(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "venues"

    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    address: Mapped[str | None] = mapped_column(String(500), nullable=True)
    city: Mapped[str] = mapped_column(String(100), default="Pune", nullable=False)
    state: Mapped[str] = mapped_column(String(100), default="Maharashtra", nullable=False)
    country: Mapped[str] = mapped_column(String(100), default="India", nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    grounds: Mapped[list["Ground"]] = relationship(back_populates="venue", cascade="all, delete-orphan")


class Ground(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "grounds"

    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    venue_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("venues.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    surface_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    length_m: Mapped[float | None] = mapped_column(Numeric(6, 2), nullable=True)
    width_m: Mapped[float | None] = mapped_column(Numeric(6, 2), nullable=True)
    capacity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    parts_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    venue: Mapped["Venue"] = relationship(back_populates="grounds")
    parts: Mapped[list["GroundPart"]] = relationship(back_populates="ground", cascade="all, delete-orphan")


class GroundPart(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "ground_parts"

    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    ground_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("grounds.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    part_index: Mapped[int] = mapped_column(Integer, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    ground: Mapped["Ground"] = relationship(back_populates="parts")
