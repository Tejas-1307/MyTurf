from sqlalchemy import create_engine, inspect

from app.core.database import ensure_pricing_rule_columns


def test_legacy_pricing_rules_table_gets_daily_pricing_columns():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY, hourly_rate NUMERIC NOT NULL)"
        )
        ensure_pricing_rule_columns(connection)

    columns = {column["name"]: column for column in inspect(engine).get_columns("pricing_rules")}
    assert columns["price_mode"]["default"] == "'HOURLY'"
    assert columns["daily_rate"]["nullable"] is True
    engine.dispose()
