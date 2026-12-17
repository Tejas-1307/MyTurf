from collections.abc import AsyncGenerator
from sqlalchemy import inspect
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from app.core.config import get_settings

settings = get_settings()

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.DEBUG,
    pool_pre_ping=True,
)


def ensure_pricing_rule_columns(connection: Connection) -> None:
    inspector = inspect(connection)
    if "pricing_rules" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("pricing_rules")}
    if "price_mode" not in columns:
        connection.exec_driver_sql(
            "ALTER TABLE pricing_rules ADD COLUMN price_mode VARCHAR(16) NOT NULL DEFAULT 'HOURLY'"
        )
    if "daily_rate" not in columns:
        connection.exec_driver_sql("ALTER TABLE pricing_rules ADD COLUMN daily_rate NUMERIC(10, 2)")


AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Yield an async database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
