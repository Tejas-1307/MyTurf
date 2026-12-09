import uuid
from pydantic import BaseModel
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentContext, require_permission
from app.models.operations import Venue

router = APIRouter(prefix="/venues", tags=["Venues"])


class VenueCreate(BaseModel):
    name: str
    address: str | None = None
    city: str = "Pune"
    state: str = "Maharashtra"
    country: str = "India"


class VenueOut(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    name: str
    city: str
    state: str
    country: str
    is_active: bool

    model_config = {"from_attributes": True}


@router.get("", response_model=list[VenueOut])
async def list_venues(
    ctx: CurrentContext = Depends(require_permission("venues.read")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Venue).where(Venue.tenant_id == ctx.tenant_id)
    return list((await db.execute(stmt)).scalars().all())


@router.post("", response_model=VenueOut, status_code=201)
async def create_venue(
    body: VenueCreate,
    ctx: CurrentContext = Depends(require_permission("venues.write")),
    db: AsyncSession = Depends(get_db),
):
    venue = Venue(
        tenant_id=ctx.tenant_id,
        name=body.name,
        address=body.address,
        city=body.city,
        state=body.state,
        country=body.country,
    )
    db.add(venue)
    await db.flush()
    await db.refresh(venue)
    return venue
