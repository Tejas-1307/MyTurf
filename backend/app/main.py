import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from alembic.config import Config
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import create_engine

import app.models  # noqa: F401
from alembic import command
from app.api.v1.router import api_v1_router
from app.core.config import get_settings
from app.core.database import AsyncSessionLocal, Base, ensure_pricing_rule_columns
from app.core.redis_client import close_redis_client
from app.seeds.seed_data import seed_database

settings = get_settings()


def _prepare_debug_database() -> None:
    sync_engine = create_engine(settings.DATABASE_SYNC_URL)
    try:
        with sync_engine.begin() as connection:
            Base.metadata.create_all(connection)
            ensure_pricing_rule_columns(connection)
        config = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
        command.upgrade(config, "head")
    finally:
        sync_engine.dispose()


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.DEBUG:
        await asyncio.to_thread(_prepare_debug_database)
        async with AsyncSessionLocal() as session:
            await seed_database(session)
    try:
        yield
    finally:
        await close_redis_client()


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.APP_NAME,
        version="0.1.0",
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_origin_regex=settings.CORS_ORIGIN_REGEX or None,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_v1_router)
    return app


app = create_app()
