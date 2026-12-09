from datetime import datetime, timedelta, timezone
import uuid
from pydantic import BaseModel, EmailStr
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentContext, require_super_admin
from app.core.exceptions import NotFoundException, TurfOSException
from app.core.security import hash_password
from app.models.identity import Role, TenantMembership, User
from app.models.operations import Ground, Venue
from app.models.saas import AuditLog, Feature, FeatureOverride, Plan, Sport, TenantSubscription
from app.models.tenant import Tenant
from app.services.audit_service import record_audit_log

router = APIRouter(prefix="/super-admin", tags=["Super Admin"])


class BusinessOnboardRequest(BaseModel):
    business_name: str
    slug: str
    owner_name: str
    owner_email: EmailStr
    owner_password: str
    plan_id: uuid.UUID
    billing_cycle: str = "MONTHLY"
    trial_days: int = 14
    default_language: str = "en"
    currency: str = "INR"
    timezone: str = "Asia/Kolkata"


class SuspendRequest(BaseModel):
    reason: str


class PlanCreate(BaseModel):
    code: str
    name: str
    description: str | None = None
    monthly_price: float
    annual_price: float
    trial_days: int = 14
    limits: dict = {}


class FeatureCreate(BaseModel):
    key: str
    name: str
    description: str | None = None
    category: str = "core"


class FeatureOverrideRequest(BaseModel):
    feature_id: uuid.UUID
    is_enabled: bool
    reason: str | None = None


class SportCreate(BaseModel):
    code: str
    name: str
    name_i18n: dict[str, str] = {}


@router.get("/dashboard")
async def super_admin_dashboard(
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    total_businesses = await db.scalar(select(func.count(Tenant.id))) or 0
    active_businesses = await db.scalar(select(func.count(Tenant.id)).where(Tenant.status == "active")) or 0
    trial_businesses = await db.scalar(select(func.count(Tenant.id)).where(Tenant.status == "trial")) or 0
    suspended_businesses = await db.scalar(select(func.count(Tenant.id)).where(Tenant.status == "suspended")) or 0
    total_venues = await db.scalar(select(func.count(Venue.id))) or 0
    total_grounds = await db.scalar(select(func.count(Ground.id))) or 0
    total_users = await db.scalar(select(func.count(User.id))) or 0

    return {
        "businesses": {
            "total": total_businesses,
            "active": active_businesses,
            "trial": trial_businesses,
            "suspended": suspended_businesses,
        },
        "infrastructure": {
            "total_venues": total_venues,
            "total_grounds": total_grounds,
            "total_users": total_users,
        },
    }


@router.get("/businesses")
async def list_businesses(
    search: str | None = None,
    status: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Tenant)
    if search:
        stmt = stmt.where(Tenant.name.ilike(f"%{search}%"))
    if status:
        stmt = stmt.where(Tenant.status == status)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    items = (await db.execute(stmt.offset((page - 1) * page_size).limit(page_size))).scalars().all()
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [
            {
                "id": str(t.id),
                "name": t.name,
                "slug": t.slug,
                "status": t.status,
                "default_language": t.default_language,
                "currency": t.currency,
                "created_at": t.created_at.isoformat(),
            }
            for t in items
        ],
    }


@router.post("/businesses", status_code=201)
async def onboard_business(
    body: BusinessOnboardRequest,
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    existing_slug = (await db.execute(select(Tenant).where(Tenant.slug == body.slug))).scalar_one_or_none()
    if existing_slug:
        raise TurfOSException(409, "Business slug already exists", "duplicate_slug")

    plan = await db.get(Plan, body.plan_id)
    if not plan:
        raise NotFoundException("Subscription plan not found")

    owner_role = (await db.execute(select(Role).where(Role.code == "TURF_OWNER"))).scalar_one_or_none()
    if not owner_role:
        raise NotFoundException("TURF_OWNER role not configured")

    tenant = Tenant(
        name=body.business_name,
        slug=body.slug,
        status="trial" if body.trial_days > 0 else "active",
        default_language=body.default_language,
        currency=body.currency,
        timezone=body.timezone,
    )
    db.add(tenant)
    await db.flush()

    owner = (await db.execute(select(User).where(User.email == body.owner_email))).scalar_one_or_none()
    if not owner:
        owner = User(
            email=body.owner_email,
            full_name=body.owner_name,
            password_hash=hash_password(body.owner_password),
            preferred_language=body.default_language,
        )
        db.add(owner)
        await db.flush()

    db.add(TenantMembership(tenant_id=tenant.id, user_id=owner.id, role_id=owner_role.id))

    now = datetime.now(timezone.utc)
    price = float(plan.annual_price if body.billing_cycle == "ANNUAL" else plan.monthly_price)
    sub = TenantSubscription(
        tenant_id=tenant.id,
        plan_id=plan.id,
        status="TRIAL" if body.trial_days > 0 else "ACTIVE",
        billing_cycle=body.billing_cycle,
        price_snapshot=price,
        discount_amount=0,
        final_amount=price,
        currency=plan.currency,
        start_date=now,
        expiry_date=now + timedelta(days=body.trial_days if body.trial_days > 0 else 30),
    )
    db.add(sub)
    await db.flush()

    await record_audit_log(
        db,
        action="business.onboarded",
        entity_type="tenant",
        entity_id=str(tenant.id),
        tenant_id=tenant.id,
        actor_user_id=ctx.user.id,
        new_value={"slug": tenant.slug, "plan": plan.code, "price_snapshot": price},
    )

    return {"id": str(tenant.id), "slug": tenant.slug, "status": tenant.status, "subscription_id": str(sub.id)}


@router.post("/businesses/{tenant_id}/suspend")
async def suspend_business(
    tenant_id: uuid.UUID,
    body: SuspendRequest,
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    tenant = await db.get(Tenant, tenant_id)
    if not tenant:
        raise NotFoundException("Business not found")
    prev = tenant.status
    tenant.status = "suspended"
    tenant.is_active = False
    await record_audit_log(
        db,
        action="business.suspended",
        entity_type="tenant",
        entity_id=str(tenant.id),
        tenant_id=tenant.id,
        actor_user_id=ctx.user.id,
        reason=body.reason,
        previous_value={"status": prev},
        new_value={"status": "suspended"},
    )
    return {"id": str(tenant.id), "status": tenant.status}


@router.post("/businesses/{tenant_id}/activate")
async def activate_business(
    tenant_id: uuid.UUID,
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    tenant = await db.get(Tenant, tenant_id)
    if not tenant:
        raise NotFoundException("Business not found")
    prev = tenant.status
    tenant.status = "active"
    tenant.is_active = True
    await record_audit_log(
        db,
        action="business.activated",
        entity_type="tenant",
        entity_id=str(tenant.id),
        tenant_id=tenant.id,
        actor_user_id=ctx.user.id,
        previous_value={"status": prev},
        new_value={"status": "active"},
    )
    return {"id": str(tenant.id), "status": tenant.status}


@router.get("/plans")
async def list_plans(ctx: CurrentContext = Depends(require_super_admin()), db: AsyncSession = Depends(get_db)):
    plans = (await db.execute(select(Plan))).scalars().all()
    return [
        {
            "id": str(p.id),
            "code": p.code,
            "name": p.name,
            "monthly_price": float(p.monthly_price),
            "annual_price": float(p.annual_price),
            "limits": p.limits,
            "is_active": p.is_active,
        }
        for p in plans
    ]


@router.post("/plans", status_code=201)
async def create_plan(
    body: PlanCreate,
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    plan = Plan(**body.model_dump())
    db.add(plan)
    await db.flush()
    await record_audit_log(
        db,
        action="plan.created",
        entity_type="plan",
        entity_id=str(plan.id),
        actor_user_id=ctx.user.id,
        new_value={"code": plan.code, "monthly_price": float(plan.monthly_price)},
    )
    return {"id": str(plan.id), "code": plan.code, "name": plan.name}


@router.get("/features")
async def list_features(ctx: CurrentContext = Depends(require_super_admin()), db: AsyncSession = Depends(get_db)):
    features = (await db.execute(select(Feature))).scalars().all()
    return [{"id": str(f.id), "key": f.key, "name": f.name, "category": f.category, "is_active": f.is_active} for f in features]


@router.post("/features", status_code=201)
async def create_feature(
    body: FeatureCreate,
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    feat = Feature(**body.model_dump())
    db.add(feat)
    await db.flush()
    return {"id": str(feat.id), "key": feat.key}


@router.post("/tenants/{tenant_id}/feature-overrides", status_code=201)
async def set_feature_override(
    tenant_id: uuid.UUID,
    body: FeatureOverrideRequest,
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    override = (
        await db.execute(
            select(FeatureOverride).where(
                FeatureOverride.tenant_id == tenant_id,
                FeatureOverride.feature_id == body.feature_id,
            )
        )
    ).scalar_one_or_none()
    if override:
        override.is_enabled = body.is_enabled
        override.reason = body.reason
    else:
        override = FeatureOverride(
            tenant_id=tenant_id,
            feature_id=body.feature_id,
            is_enabled=body.is_enabled,
            reason=body.reason,
        )
        db.add(override)
    await db.flush()
    await record_audit_log(
        db,
        action="feature.override_set",
        entity_type="feature_override",
        entity_id=str(override.id),
        tenant_id=tenant_id,
        actor_user_id=ctx.user.id,
        reason=body.reason,
        new_value={"is_enabled": body.is_enabled},
    )
    return {"id": str(override.id), "is_enabled": override.is_enabled}


@router.get("/sports")
async def list_sports(ctx: CurrentContext = Depends(require_super_admin()), db: AsyncSession = Depends(get_db)):
    sports = (await db.execute(select(Sport))).scalars().all()
    return [{"id": str(s.id), "code": s.code, "name": s.name, "is_active": s.is_active} for s in sports]


@router.post("/sports", status_code=201)
async def create_sport(
    body: SportCreate,
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    sport = Sport(**body.model_dump())
    db.add(sport)
    await db.flush()
    return {"id": str(sport.id), "code": sport.code, "name": sport.name}


@router.get("/audit-logs")
async def list_audit_logs(
    limit: int = Query(50, ge=1, le=200),
    ctx: CurrentContext = Depends(require_super_admin()),
    db: AsyncSession = Depends(get_db),
):
    logs = (await db.execute(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit))).scalars().all()
    return [
        {
            "id": str(l.id),
            "action": l.action,
            "entity_type": l.entity_type,
            "entity_id": l.entity_id,
            "tenant_id": str(l.tenant_id) if l.tenant_id else None,
            "reason": l.reason,
            "created_at": l.created_at.isoformat(),
        }
        for l in logs
    ]


@router.get("/system-health")
async def system_health(ctx: CurrentContext = Depends(require_super_admin()), db: AsyncSession = Depends(get_db)):
    await db.execute(select(1))
    return {"api": "healthy", "database": "connected"}
