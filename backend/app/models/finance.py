from datetime import date
import uuid
from sqlalchemy import Date, ForeignKey, Numeric, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column
from app.core.database import Base
from app.models.base import TimestampMixin, UUIDPrimaryKeyMixin


class Expense(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "expenses"

    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    amount: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    expense_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    payment_method: Mapped[str] = mapped_column(String(32), default="UPI", nullable=False)
    paid_to: Mapped[str | None] = mapped_column(String(150), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)


class CashClosing(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "cash_closings"

    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True)
    closing_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    opening_cash: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    cash_collected: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    cash_expenses: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    expected_closing: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    actual_closing: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    difference: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), nullable=True)
