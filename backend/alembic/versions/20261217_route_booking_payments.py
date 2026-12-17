import sqlalchemy as sa

from alembic import op

revision = "20261217_route_payments"
down_revision = "20261217_player_rls"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return

    tables = set(sa.inspect(bind).get_table_names())
    if "booking_payment_orders" not in tables:
        op.create_table(
            "booking_payment_orders",
            sa.Column("tenant_id", sa.Uuid(), nullable=False),
            sa.Column("booking_id", sa.Uuid(), nullable=False),
            sa.Column("provider", sa.String(length=32), nullable=False),
            sa.Column("provider_order_id", sa.String(length=100), nullable=False),
            sa.Column("provider_payment_id", sa.String(length=100), nullable=True),
            sa.Column("provider_refund_id", sa.String(length=100), nullable=True),
            sa.Column("idempotency_key", sa.String(length=64), nullable=False),
            sa.Column("public_token_hash", sa.String(length=64), nullable=False),
            sa.Column("amount_paise", sa.Integer(), nullable=False),
            sa.Column("currency", sa.String(length=10), nullable=False),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="CREATED"),
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["booking_id"], ["bookings.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("provider_order_id", name="uq_payment_orders_provider_order"),
            sa.UniqueConstraint("provider_payment_id", name="uq_payment_orders_provider_payment"),
            sa.UniqueConstraint("public_token_hash", name="uq_payment_orders_public_token_hash"),
            sa.UniqueConstraint("tenant_id", "idempotency_key", name="uq_payment_orders_idempotency"),
        )
        op.create_index(
            "ix_booking_payment_orders_tenant_id",
            "booking_payment_orders",
            ["tenant_id"],
        )
        op.create_index(
            "ix_booking_payment_orders_booking_id",
            "booking_payment_orders",
            ["booking_id"],
        )

    op.execute("ALTER TABLE public.booking_payment_orders ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE public.booking_payment_orders FORCE ROW LEVEL SECURITY")
    op.execute("DROP POLICY IF EXISTS tenant_scope ON public.booking_payment_orders")
    op.execute(
        "CREATE POLICY tenant_scope ON public.booking_payment_orders "
        "USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid "
        "OR current_setting('app.bypass_rls', true) = 'on') "
        "WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid "
        "OR current_setting('app.bypass_rls', true) = 'on')"
    )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    op.execute("DROP POLICY IF EXISTS tenant_scope ON public.booking_payment_orders")
    op.drop_table("booking_payment_orders")
