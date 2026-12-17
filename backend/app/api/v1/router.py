from fastapi import APIRouter
from app.api.v1.endpoints import auth, bookings_public, health, owner, players, super_admin, venues

api_v1_router = APIRouter(prefix="/api/v1")
api_v1_router.include_router(health.router)
api_v1_router.include_router(auth.router)
api_v1_router.include_router(players.router)
api_v1_router.include_router(venues.router)
api_v1_router.include_router(super_admin.router)
api_v1_router.include_router(owner.router)
api_v1_router.include_router(bookings_public.router)
