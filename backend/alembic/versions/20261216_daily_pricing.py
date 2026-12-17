import sqlalchemy as sa

from alembic import op

revision = "20261216_daily"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if "pricing_rules" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("pricing_rules")}
    if "price_mode" not in columns:
        op.add_column(
            "pricing_rules",
            sa.Column("price_mode", sa.String(length=16), server_default="HOURLY", nullable=False),
        )
    if "daily_rate" not in columns:
        op.add_column("pricing_rules", sa.Column("daily_rate", sa.Numeric(10, 2), nullable=True))


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    if "pricing_rules" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("pricing_rules")}
    if "daily_rate" in columns:
        op.drop_column("pricing_rules", "daily_rate")
    if "price_mode" in columns:
        op.drop_column("pricing_rules", "price_mode")
