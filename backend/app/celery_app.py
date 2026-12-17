from celery import Celery

from app.core.config import get_settings

settings = get_settings()

celery_app = Celery(
    "turfos",
    broker=settings.CELERY_BROKER_URL,
    backend=settings.CELERY_RESULT_BACKEND,
    include=["app.tasks.booking_holds"],
)
celery_app.conf.update(
    accept_content=["json"],
    enable_utc=True,
    task_serializer="json",
    result_serializer="json",
    timezone="UTC",
    beat_schedule={
        "expire-booking-holds-every-minute": {
            "task": "app.tasks.booking_holds.expire_booking_holds",
            "schedule": 60.0,
        }
    },
)
