from datetime import time
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator


class _SettingsSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProfileSettings(_SettingsSchema):
    display_name: str = Field(default="TurfOS", min_length=1, max_length=60)
    tagline: str = Field(default="", max_length=100)
    logo_url: str = ""
    primary_brand_color: str = Field(default="#18330C", pattern=r"^#[0-9A-Fa-f]{6}$")
    contact_phone: str = Field(default="", max_length=32)


class LocalizationSettings(_SettingsSchema):
    default_language: Literal["en", "hi", "mr"] = "en"
    timezone: str = Field(default="Asia/Kolkata", min_length=1, max_length=64)


class BookingSettings(_SettingsSchema):
    default_open_time: str = "06:00"
    default_close_time: str = "23:00"
    slot_duration_minutes: int = Field(default=60, ge=30, le=1440)
    advance_booking_days: int = Field(default=30, ge=1, le=180)
    allow_self_booking: bool = True
    require_owner_approval: bool = False

    @field_validator("default_open_time", "default_close_time")
    @classmethod
    def validate_time(cls, value: str) -> str:
        try:
            time.fromisoformat(value)
        except ValueError as exc:
            raise ValueError("time must use HH:MM format") from exc
        if len(value) != 5:
            raise ValueError("time must use HH:MM format")
        return value

    @field_validator("slot_duration_minutes")
    @classmethod
    def validate_slot_duration(cls, value: int) -> int:
        if value % 30:
            raise ValueError("slot duration must be in 30-minute increments")
        return value


class CancellationSettings(_SettingsSchema):
    cancellation_allowed: bool = True
    free_cancellation_hours: int = Field(default=24, ge=0, le=720)
    rescheduling_allowed: bool = True


class PaymentSettings(_SettingsSchema):
    upi_id: str = Field(default="", max_length=255)
    allow_cash: bool = True
    allow_upi: bool = True
    allow_pay_at_venue: bool = True
    advance_percentage: float = Field(default=0, ge=0, le=100)


class NotificationSettings(_SettingsSchema):
    email_enabled: bool = True
    in_app_enabled: bool = True
    booking_reminder_hours: int = Field(default=2, ge=0, le=720)


SETTINGS_SCHEMAS: dict[str, type[_SettingsSchema]] = {
    "profile": ProfileSettings,
    "localization": LocalizationSettings,
    "booking": BookingSettings,
    "cancellation": CancellationSettings,
    "payments": PaymentSettings,
    "notifications": NotificationSettings,
}


class TenantSettingsUpdate(BaseModel):
    section: Literal[
        "profile", "localization", "booking", "cancellation", "payments", "notifications"
    ]
    data: dict[str, Any]

    @model_validator(mode="after")
    def validate_section_data(self) -> "TenantSettingsUpdate":
        schema = SETTINGS_SCHEMAS[self.section]
        try:
            schema.model_validate(self.data)
        except ValidationError as exc:
            raise ValueError(f"Invalid {self.section} settings: {exc}") from exc
        return self


def resolve_owner_settings(tenant: Any) -> dict[str, Any]:
    stored = tenant.settings or {}
    profile = ProfileSettings.model_validate(
        {
            "display_name": stored.get("display_name") or tenant.name,
            "tagline": stored.get("tagline", ""),
            "logo_url": stored.get("logo_url", ""),
            "primary_brand_color": stored.get("primary_brand_color", "#18330C"),
            "contact_phone": stored.get("contact_phone", ""),
        }
    ).model_dump()

    return {
        "profile": profile,
        "localization": LocalizationSettings.model_validate(
            {
                "default_language": tenant.default_language,
                "timezone": tenant.timezone,
            }
        ).model_dump(),
        "booking": BookingSettings.model_validate(stored.get("booking") or {}).model_dump(),
        "cancellation": CancellationSettings.model_validate(
            stored.get("cancellation") or {}
        ).model_dump(),
        "payments": PaymentSettings.model_validate(stored.get("payments") or {}).model_dump(),
        "notifications": NotificationSettings.model_validate(
            stored.get("notifications") or {}
        ).model_dump(),
        "subscription": {
            "status": tenant.status,
            "slug": tenant.slug,
        },
    }
