# TurfOS — Production Deployment Guide (Hostinger Ubuntu KVM VPS)

## 1. Prerequisites
- Ubuntu 24.04 LTS VPS with Docker & Docker Compose v2 installed.
- Domain (`turfos.in`) with DNS A-records pointing to the VPS IP.
- Razorpay production & Route credentials (after merchant KYC approval).

## 2. Environment Setup
1. Clone the repository and copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Set a strong 64-character `SECRET_KEY`, unique `POSTGRES_ADMIN_PASSWORD` and `APP_DB_PASSWORD`, SMTP settings, and production `CORS_ORIGINS` in `.env`. Set `PUBLIC_ROOT_DOMAIN` to your base domain (for example, `turfos.in`) and configure a wildcard DNS record (`*.turfos.in`) to point to the VPS. Caddy issues on-demand certificates only for the base domain and active tenant subdomains. Keep the admin database URL for migrations; the API connects with the restricted `APP_DB_USER`.
3. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, and `SMTP_FROM_EMAIL` to enable player email OTP. OTP requests return a service-unavailable error until SMTP is configured.
4. Configure the frontend API URL as same-origin `/api/v1` for the Caddy deployment so each tenant site sends API requests through its own hostname.
5. To enable online checkout, set `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. The key prefix must match the selected mode. Configure the Razorpay webhook URL as `https://<your-domain>/api/v1/payments/webhooks/razorpay` and subscribe to `payment.captured` and `payment.failed`. Online checkout stays unavailable until both the owner payout account and webhook configuration are ready. Owners connect the payout account from **Settings → Payments**; raw bank account, IFSC, and PAN values are sent to Razorpay and are not retained by MyTurf.
6. `BOOKING_HOLD_DURATION_MINUTES` controls online checkout holds and must be between 1 and 30 minutes (default 10).

For local tenant-site testing, open `http://kothrud-arena.localhost:5173`; tenant subdomains resolve from the tenant slug. The root site at `http://localhost:5173` shows the public turf directory.

Public branding is read from tenant settings: `primary_brand_color`, `logo_url`, and the optional `public_site` object (`subdomain`, `custom_domain`, `theme.primary_color`, `labels`, and `features`). If omitted, the tenant slug is used as the subdomain. Public labels are limited to `business`, `venue`, `ground`, `sport`, `parts`, `date`, and `book_button`; feature flags are limited to `memberships`, `tournaments`, `online_payments`, and `daily_pricing`, alongside booking/payment settings.

## 3. Launch Services
```bash
docker compose up -d --build
```

Compose provisions the non-superuser API role before starting the backend. On an existing PostgreSQL volume, the provisioner also applies role grants to existing tables. Apply schema changes through Alembic before deploying with `DEBUG=false`:
```bash
docker compose run --rm backend alembic upgrade head
```

Compose also starts a Celery worker and beat scheduler. Beat releases expired booking holds once a minute; keep both services running for hold cleanup.

## 4. Bootstrap Initial Super Admin
```bash
docker exec -it turfos_backend python -m app.seeds.bootstrap_super_admin
```

## 5. Automated Backups
Schedule `infra/scripts/backup.sh` via cron (daily at 02:00 UTC):
```cron
0 2 * * * /opt/turfos/infra/scripts/backup.sh >> /var/log/turfos_backup.log 2>&1
```
