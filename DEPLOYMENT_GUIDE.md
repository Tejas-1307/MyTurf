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
2. Set a strong 64-character `SECRET_KEY`, production `DATABASE_URL`, `REDIS_URL`, and `CORS_ORIGINS` in `.env`.

## 3. Launch Services
```bash
docker compose up -d --build
```

## 4. Bootstrap Initial Super Admin
```bash
docker exec -it turfos_backend python -m app.seeds.bootstrap_super_admin
```

## 5. Automated Backups
Schedule `infra/scripts/backup.sh` via cron (daily at 02:00 UTC):
```cron
0 2 * * * /opt/turfos/infra/scripts/backup.sh >> /var/log/turfos_backup.log 2>&1
```
