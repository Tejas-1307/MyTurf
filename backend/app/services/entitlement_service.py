import uuid
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models.saas import Feature, FeatureOverride, Plan, PlanFeature, TenantSubscription


async def has_feature(db: AsyncSession, tenant_id: uuid.UUID, feature_key: str) -> bool:
    """Resolve feature entitlement: platform status -> tenant override -> active subscription plan."""
    feature = (
        await db.execute(select(Feature).where(Feature.key == feature_key, Feature.is_active.is_(True)))
    ).scalar_one_or_none()
    if not feature:
        return False

    override = (
        await db.execute(
            select(FeatureOverride).where(
                FeatureOverride.tenant_id == tenant_id,
                FeatureOverride.feature_id == feature.id,
            )
        )
    ).scalar_one_or_none()
    if override is not None:
        return override.is_enabled

    sub = (
        await db.execute(
            select(TenantSubscription)
            .where(
                TenantSubscription.tenant_id == tenant_id,
                TenantSubscription.status.in_(["TRIAL", "ACTIVE", "EXPIRING_SOON", "GRACE_PERIOD"]),
            )
            .order_by(TenantSubscription.created_at.desc())
        )
    ).scalars().first()
    if not sub:
        return False

    pf = (
        await db.execute(
            select(PlanFeature).where(
                PlanFeature.plan_id == sub.plan_id,
                PlanFeature.feature_id == feature.id,
            )
        )
    ).scalar_one_or_none()
    return pf is not None


async def check_limit(db: AsyncSession, tenant_id: uuid.UUID, resource_key: str, current_usage: int) -> bool:
    """Return True if current_usage is strictly below the plan's configured limit."""
    sub = (
        await db.execute(
            select(TenantSubscription)
            .where(
                TenantSubscription.tenant_id == tenant_id,
                TenantSubscription.status.in_(["TRIAL", "ACTIVE", "EXPIRING_SOON", "GRACE_PERIOD"]),
            )
            .order_by(TenantSubscription.created_at.desc())
        )
    ).scalars().first()
    if not sub:
        return False

    plan = await db.get(Plan, sub.plan_id)
    if not plan:
        return False

    limit = plan.limits.get(resource_key)
    if limit is None:
        return True
    return current_usage < int(limit)
