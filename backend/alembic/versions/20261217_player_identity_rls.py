import sqlalchemy as sa

from alembic import op

revision = "20261217_player_rls"
down_revision = "20261216_daily"
branch_labels = None
depends_on = None

_TENANT_TABLES = (
    "tenant_memberships",
    "venues",
    "grounds",
    "ground_parts",
    "customers",
    "pricing_rules",
    "bookings",
    "booking_parts",
    "booking_payments",
    "tenant_subscriptions",
    "feature_overrides",
    "audit_logs",
    "membership_plans",
    "memberships",
    "tournaments",
    "booking_qr_codes",
    "expenses",
    "cash_closings",
    "organizations",
    "event_enquiries",
    "event_bookings",
)


def _create_tenant_policies() -> None:
    bind = op.get_bind()
    existing_tables = set(sa.inspect(bind).get_table_names())
    tenant_expression = (
        "tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid "
        "OR current_setting('app.bypass_rls', true) = 'on'"
    )

    for table_name in _TENANT_TABLES:
        if table_name not in existing_tables:
            continue
        columns = {column["name"] for column in sa.inspect(bind).get_columns(table_name)}
        if "tenant_id" not in columns:
            continue
        op.execute(sa.text(f'ALTER TABLE public."{table_name}" ENABLE ROW LEVEL SECURITY'))
        op.execute(sa.text(f'ALTER TABLE public."{table_name}" FORCE ROW LEVEL SECURITY'))
        op.execute(sa.text(f'DROP POLICY IF EXISTS tenant_scope ON public."{table_name}"'))
        op.execute(
            sa.text(
                f'CREATE POLICY tenant_scope ON public."{table_name}" '
                f"USING ({tenant_expression}) WITH CHECK ({tenant_expression})"
            )
        )

    if "tenant_memberships" in existing_tables:
        op.execute(
            sa.text(
                "DROP POLICY IF EXISTS player_read_own_memberships ON public.tenant_memberships"
            )
        )
        op.execute(
            sa.text(
                "CREATE POLICY player_read_own_memberships ON public.tenant_memberships "
                "FOR SELECT USING (user_id = "
                "NULLIF(current_setting('app.current_user_id', true), '')::uuid)"
            )
        )

    if "customers" in existing_tables:
        op.execute(sa.text("DROP POLICY IF EXISTS player_read_own_customer ON public.customers"))
        op.execute(
            sa.text(
                "CREATE POLICY player_read_own_customer ON public.customers "
                "FOR SELECT USING (user_id = "
                "NULLIF(current_setting('app.current_user_id', true), '')::uuid)"
            )
        )

    if "bookings" in existing_tables and "customers" in existing_tables:
        op.execute(sa.text("DROP POLICY IF EXISTS player_read_own_bookings ON public.bookings"))
        op.execute(
            sa.text(
                "CREATE POLICY player_read_own_bookings ON public.bookings FOR SELECT USING ("
                "EXISTS (SELECT 1 FROM public.customers AS c "
                "WHERE c.id = bookings.customer_id AND c.user_id = "
                "NULLIF(current_setting('app.current_user_id', true), '')::uuid))"
            )
        )

    for table_name in ("booking_parts", "booking_payments"):
        if table_name not in existing_tables or "bookings" not in existing_tables:
            continue
        op.execute(sa.text(f'DROP POLICY IF EXISTS player_read_own_rows ON public."{table_name}"'))
        op.execute(
            sa.text(
                f'CREATE POLICY player_read_own_rows ON public."{table_name}" FOR SELECT USING ('
                f"EXISTS (SELECT 1 FROM public.bookings AS b "
                f"WHERE b.id = {table_name}.booking_id))"
            )
        )


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return

    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    if "users" in tables:
        user_columns = {column["name"]: column for column in inspector.get_columns("users")}
        password_column = user_columns.get("password_hash")
        if password_column and not password_column["nullable"]:
            op.alter_column(
                "users",
                "password_hash",
                existing_type=sa.String(length=255),
                nullable=True,
            )

    if "customers" in tables:
        customer_columns = {column["name"] for column in inspector.get_columns("customers")}
        if "user_id" not in customer_columns:
            op.add_column(
                "customers",
                sa.Column("user_id", sa.Uuid(), nullable=True),
            )
        foreign_keys = inspector.get_foreign_keys("customers")
        if not any(
            foreign_key.get("constrained_columns") == ["user_id"]
            and foreign_key.get("referred_table") == "users"
            for foreign_key in foreign_keys
        ):
            op.create_foreign_key(
                "fk_customers_user_id_users",
                "customers",
                "users",
                ["user_id"],
                ["id"],
                ondelete="SET NULL",
            )
        indexes = inspector.get_indexes("customers")
        if not any(index.get("column_names") == ["user_id"] for index in indexes):
            op.create_index("ix_customers_user_id", "customers", ["user_id"])
        unique_constraints = inspector.get_unique_constraints("customers")
        if not any(
            constraint.get("column_names") == ["tenant_id", "user_id"]
            for constraint in unique_constraints
        ):
            op.create_unique_constraint(
                "uq_tenant_customer_user", "customers", ["tenant_id", "user_id"]
            )
        _create_tenant_policies()
    else:
        _create_tenant_policies()


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return

    tables = set(sa.inspect(bind).get_table_names())
    for table_name in _TENANT_TABLES:
        if table_name not in tables:
            continue
        op.execute(sa.text(f'DROP POLICY IF EXISTS tenant_scope ON public."{table_name}"'))
        op.execute(sa.text(f'ALTER TABLE public."{table_name}" NO FORCE ROW LEVEL SECURITY'))
        op.execute(sa.text(f'ALTER TABLE public."{table_name}" DISABLE ROW LEVEL SECURITY'))

    for table_name, policy_name in (
        ("tenant_memberships", "player_read_own_memberships"),
        ("customers", "player_read_own_customer"),
        ("bookings", "player_read_own_bookings"),
        ("booking_parts", "player_read_own_rows"),
        ("booking_payments", "player_read_own_rows"),
    ):
        if table_name in tables:
            op.execute(sa.text(f'DROP POLICY IF EXISTS "{policy_name}" ON public."{table_name}"'))

    if "customers" in tables:
        columns = {column["name"] for column in sa.inspect(bind).get_columns("customers")}
        if "user_id" in columns:
            for constraint in sa.inspect(bind).get_unique_constraints("customers"):
                if constraint.get("column_names") == ["tenant_id", "user_id"]:
                    op.drop_constraint(constraint["name"], "customers", type_="unique")
            for index in sa.inspect(bind).get_indexes("customers"):
                if index.get("column_names") == ["user_id"]:
                    op.drop_index(index["name"], table_name="customers")
            for foreign_key in sa.inspect(bind).get_foreign_keys("customers"):
                if (
                    foreign_key.get("constrained_columns") == ["user_id"]
                    and foreign_key.get("referred_table") == "users"
                    and foreign_key.get("name")
                ):
                    op.drop_constraint(foreign_key["name"], "customers", type_="foreignkey")
            op.drop_column("customers", "user_id")
