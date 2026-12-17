import re
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import get_current_player
from app.core.exceptions import TurfOSException
from app.models.identity import User

router = APIRouter(prefix="/players", tags=["Players"])


class PlayerProfileUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=200)
    phone: str | None = Field(default=None, min_length=7, max_length=32)
    preferred_language: Literal["en", "hi", "mr"] | None = None

    @field_validator("full_name")
    @classmethod
    def normalize_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        if not normalized:
            raise ValueError("Full name cannot be blank")
        return normalized

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        if normalized and not re.fullmatch(r"\+?[0-9][0-9 ()-]{5,30}", normalized):
            raise ValueError("Enter a valid phone number")
        return normalized or None


def _profile(user: User) -> dict[str, str | None]:
    return {
        "id": str(user.id),
        "email": user.email,
        "full_name": user.full_name,
        "phone": user.phone,
        "preferred_language": user.preferred_language,
    }


@router.get("/me")
async def get_player_profile(user: User = Depends(get_current_player)):
    return _profile(user)


@router.patch("/me")
async def update_player_profile(
    body: PlayerProfileUpdate,
    user: User = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
):
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise TurfOSException(422, "At least one profile field is required", "empty_profile_update")
    for field, value in changes.items():
        setattr(user, field, value)
    await db.flush()
    return _profile(user)
