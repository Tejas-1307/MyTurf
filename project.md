# Turf Booking SaaS Platform: End-to-End Project Document

Prepared for Tejas Salunkhe · 3 December 2026 · Version 3 draft for
review

## 1. Project summary

A multi-tenant platform, delivered as a web app and a mobile app, that
sports turf owners subscribe to in order to take online bookings.
Players book turf slots by the hour, by the day or through memberships.
Each turf business gets its own name, branding, grounds, prices,
policies and staff, all configured from the platform without writing
code per client.

**Core principles**

- One codebase and one deployment for every client. Differences between
  clients live in the database as configuration.

- Clients are onboarded and configured from the super admin panel. After
  onboarding, the owner manages day-to-day settings from their own admin
  panel, within the limits of their plan.

- Subscription money goes to the super admin's Razorpay account. Player
  booking money goes to the turf owner through Razorpay Route.

- Built with free and open-source tools. The paid items are the
  Hostinger VPS, a domain, Razorpay transaction fees, and app store
  developer fees.

**Success criteria**

- A new turf can be fully onboarded in under 30 minutes from the super
  admin, with no code change or redeploy.

- Double booking is impossible, enforced by the database.

- Players who have paid never lose a slot.

- Owners receive their booking money in their own bank account.

## 2. Business model

- Turf owners buy a plan, billed monthly or yearly (example price
  discussed: around 2,000 rupees per year). The super admin defines
  plans, prices, features and limits.

- Whenever a subscription starts or expires, the owner sees the current
  price from the plan table. The price paid is stored on the
  subscription record, and a later price change applies only from the
  next renewal. Per-client special prices are supported for pilots and
  discounts.

- At launch, the super admin onboards clients manually. Self-signup and
  self-serve plan purchase come later without changing the design.

- Optional later: a setup fee, tiered plans (Basic and Pro), and a
  per-booking commission. The schema carries a commission field from day
  one.

- At a low price per client, support effort is the real cost. Write
  support terms into the owner agreement.

## 3. Roles and permissions

| Role               | Scope                 | Main abilities                                                                                                                                                                  |
|--------------------|-----------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Super admin (you)  | Whole platform        | Onboard, approve and suspend clients; define plans and prices; see all customers, plans and expiries; global sports list; platform analytics; audited impersonation for support |
| Turf owner (admin) | One business          | Branding and name, venues, grounds and parts, sports, prices, booking window, policies, memberships, tournaments, staff, reports, payouts, plan choice and renewal              |
| Manager and staff  | One business, limited | Calendar, walk-in bookings, check-in, limited edits                                                                                                                             |
| Player             | Own data              | Browse, book, pay, memberships, history, cancel                                                                                                                                 |

Permissions are stored as data (role-based access control), so roles can
change without code changes. Plan-controlled items such as plan,
subscription dates, entitlement overrides, slug and domain, and
commission can be edited only by the super admin.

## 4. System architecture

**Hierarchy:** Platform, then Tenant (a turf business), then Venue (a
location), then Ground, then Parts. One owner may have several venues.

**Multi-tenancy:** one shared PostgreSQL database. Every tenant-owned
table carries tenant_id, and PostgreSQL Row-Level Security makes
cross-tenant reads impossible even if application code forgets a filter.
Each request resolves its tenant from the user's role, the subdomain or
the app context. Alternatives (schema per tenant, database per tenant)
were rejected as too heavy for a VPS-hosted product at this stage.

**Components**

- API service (FastAPI) behind a reverse proxy

- Background workers and scheduler for hold expiry, reminders,
  subscription state changes, reconciliation and backups

- PostgreSQL and Redis

- Tenant-branded web booking sites on subdomains, a platform directory,
  the owner admin panel and the super admin panel

- One mobile app (customer experience first, staff screens by role)

## 5. Technology stack (all free and open source)

| Layer              | Tool                                                                |
|--------------------|---------------------------------------------------------------------|
| Backend            | FastAPI, SQLAlchemy, Alembic, Pydantic                              |
| Database           | PostgreSQL with the btree_gist extension and Row-Level Security     |
| Cache and jobs     | Redis, Celery workers and Celery Beat scheduler                     |
| Web                | Next.js or React, Tailwind, shadcn/ui                               |
| Mobile             | React Native with Expo (Flutter is an equal alternative)            |
| Push notifications | Firebase Cloud Messaging                                            |
| Proxy and HTTPS    | Caddy with wildcard subdomains and on-demand TLS for custom domains |
| Containers and CI  | Docker Compose, GitHub Actions deploying over SSH                   |
| Monitoring         | Sentry free tier, Uptime Kuma, rotated Docker logs                  |
| Files and images   | Local volume at first, then Cloudflare R2 or Backblaze free tier    |
| Email              | Free SMTP tiers at first, a proper provider as volume grows         |
| PDF invoices       | ReportLab                                                           |
| Testing            | Pytest (including concurrency and tenant isolation), Playwright     |

AWS services are not used. Replacements: Docker Compose for ECS,
PostgreSQL on the VPS for RDS, Redis plus Celery for SQS, Lambda and
EventBridge, Caddy for load balancer and TLS, and rclone to free object
storage for backups.

## 6. Configuration framework

The goal is zero per-client code. Never write tenant-specific
conditions, tables or deployments.

**What is configurable**

- Identity: name, slug and subdomain, custom domain, logo, colors,
  fonts, contact, GST details, terms text

- Terminology: whether the business says turf, ground, court or arena

- Catalog: sports (global list plus custom), venues, grounds,
  dimensions, number of parts, images

- Pricing: price per hour per sport per part, with later rules for peak,
  weekend and holiday

- Booking rules: booking window, minimum notice, release time, minimum
  and maximum hours, buffer time, hold duration, opening hours, closed
  dates

- Policies: cancellation and refund tiers, no-show rules, membership
  pause and release rules

- Memberships, tournaments, notifications and templates, invoice
  templates, roles and staff, locale

**How it is built**

- Settings inherit through layers: platform defaults, then plan, then
  tenant, then venue, then ground. The most specific value wins.

- Core fields such as prices use typed columns. Flexible policies use
  JSONB validated by a schema, so a bad value can never be saved. The
  admin forms are generated from the same schema.

- Resolved configuration is cached in Redis and invalidated on change.
  Every change is versioned and audited so it can be rolled back.

- Each setting has an editable_by flag that decides whether owners or
  only the super admin can change it.

**Feature flags and entitlements:** a catalog of features (memberships,
tournaments, reports, custom domain, white-label app, WhatsApp and so
on). A plan bundles features and limits (venues, grounds, parts, staff,
bookings per month). The super admin can override per client. Code asks
whether a tenant has a feature or is within a limit and never checks
plan names.

**What stays fixed in code:** the overlap rule, hold-and-confirm logic,
webhook handling, security and tenant isolation. Add configuration only
where real clients ask for it.

## 7. Super admin panel and client onboarding

**Panel contents**

- Client list with turf name, owner, plan, billing period, start and
  expiry, status, payment readiness, bookings and gross volume, with an
  expiring-soon filter

- Plans and prices, features and limits, per-client overrides and
  special prices

- Global sports catalog, blueprints (starter configurations) and
  notification and invoice templates

- Subscription ledger, renewals, invoices and an expected revenue view

- Support tools: audited impersonation, usage against limits,
  announcements

- System health: failed webhooks, job queues, error rates

- Audit log and config history with rollback

**Onboarding flow**

1.  The super admin clicks Create client and enters business name, owner
    details, city and GST details.

2.  The system creates the tenant, slug and subdomain, and the owner
    login, then emails the owner a set-password link.

3.  A blueprint is applied: sample sports, default cancellation policy,
    notification templates and a starter membership plan. A blueprint
    can also be cloned from an existing tenant.

4.  The plan, billing period, price and trial are assigned.

5.  The owner (or the super admin on their behalf) completes branding,
    venue, grounds and parts, sports, prices, opening hours, booking
    window and policies.

6.  KYC and bank details are collected and a Razorpay linked account is
    created (section 14). Payment readiness is checked.

7.  A go-live check confirms at least one ground, a price, a policy and
    payment readiness. A sandbox mode lets the owner make test bookings
    first.

8.  The turf goes live on its subdomain and in the app directory.

CSV import supports bulk loading of grounds, prices and customers.

## 8. Turf owner admin panel

- Branding and name (changes may be flagged for super admin review),
  contact details and booking page content

- Sports, venues, grounds with length and width, and number of parts
  (Part 1 to Part N are created automatically)

- Price per hour per sport per part, booking window, closed dates and
  policies

- Calendar per ground with parts as rows and hours as columns

- Walk-in and cash bookings, maintenance blocks

- Membership plans and members, tournaments

- Payments, refunds, invoices and a payout and settlement dashboard

- Reports: revenue, utilization, peak hours, member versus walk-in
  share, customer list

- Staff accounts and roles, audit log

- Subscription page: plan, dates, days left, features, invoice history,
  renew or upgrade

Locked features show an upgrade prompt, and reaching a limit shows a
clear message such as the number of grounds the plan allows.

## 9. Player journey (web and mobile)

1.  Log in with an OTP (email at first, phone later).

2.  Choose a turf, then a sport, then the parts (or the whole ground)
    and a date.

3.  See availability: free slots, slots not yet released (greyed out),
    and slots reserved for members or tournaments.

4.  Select consecutive hours. The price populates live as hours
    multiplied by parts multiplied by the hourly rate, and is always
    recomputed on the server.

5.  Pay through Razorpay while the slot is held, with a visible
    countdown.

6.  The payment webhook confirms the booking. Only then is the slot
    permanently reserved, and the player receives a confirmation and
    invoice.

7.  The player views bookings, cancels under the owner's policy and
    receives refunds to the original payment method.

The mobile app loads each tenant's theme, labels and features at
startup, so branding and feature changes need no store update. APIs are
versioned (/api/v1) with a minimum app version check.

## 10. Booking engine rules

- **Parts.** Each ground is split by the admin into N parts. A booking
  occupies one or more parts for a time range, so a whole-ground booking
  blocks every part and a part booking blocks the whole-ground option
  automatically.

- **No double booking.** A database exclusion constraint on part and
  time range makes overlaps impossible, even under simultaneous
  requests.

CREATE EXTENSION btree_gist;  
ALTER TABLE booking_parts ADD CONSTRAINT no_part_overlap  
EXCLUDE USING gist (part_id WITH =, during WITH &&) WHERE (is_active);

- **Holds.** A pending booking holds its slots for about 10 minutes.
  Expired holds are released by a background job.

- **Clash priority: the player wins.** Confirmed bookings, member slots
  and active holds always beat tournaments.

- **Pricing.** Price per hour per sport per part, so the total is rate
  times parts times hours. A separate whole-ground price and peak or
  weekend rules are designed for but built later. The amount paid is
  stored on the booking so later price changes affect only new bookings.

- **Time.** Store UTC, display local time (IST), and keep a timezone per
  venue for future expansion.

- **Safe edits.** Anything with bookings is deactivated, never deleted.
  Reducing the number of parts is blocked while future bookings
  reference them.

## 11. Booking window and closed dates

The owner decides how far ahead slots are open.

- **Rolling window:** for example 7 days, 4 weeks or 3 months ahead,
  with a new day opening automatically.

- **Fixed open-until date:** extended manually when the owner is ready.

- Optional minimum notice and a daily release time. Members can be given
  a longer window to renew early.

- The availability API shows slots beyond the cutoff as not yet open,
  and the booking API re-checks the cutoff on the server.

- Closed dates (holidays and maintenance) are marked unavailable.

## 12. Memberships

- Plans of 3 months, 6 months and 1 year, with a discount or fixed price
  set by the owner.

- A member picks sport, parts, weekdays and a time window, for example
  Monday to Friday, 6 to 7 PM, for 6 months.

- The system checks every date in the period. Clashing dates are shown
  and the member picks another time or skips those dates with a price
  adjustment.

- After one upfront payment, the system creates a normal booking for
  every date with type MEMBERSHIP. These reserve the slot in the same
  table, so they appear as reserved everywhere and are protected by the
  same overlap rule.

- Supporting rules: pause for a limited number of days, release a
  session in advance, prorated refund, renewal reminders with the
  member's slot offered for renewal first, and owner-created memberships
  for cash members.

## 13. Tournaments

- The owner picks ground, parts, date range and daily time window, then
  runs Check availability.

- Free slots can be blocked. Clashing slots are listed with the reason
  (booked, member slot or payment in progress). Publishing is not
  allowed until there are no clashes, so the admin changes dates, times
  or parts.

- Publishing blocks all slots in one transaction, and players see
  Reserved: Tournament.

- Slots beyond the booking window can be blocked in advance. Drafts
  reserve nothing, and cancelling or editing releases the blocks.

- Before scheduling, the owner sees members whose plans expire soon, so
  a tournament does not take a loyal member's regular slot.

- Optional: public tournament page, team registration and entry fee.

## 14. Payments

| Stream                   | Who pays   | Who receives | Mechanism                                             |
|--------------------------|------------|--------------|-------------------------------------------------------|
| Subscription             | Turf owner | Super admin  | Standard Razorpay order on the platform account       |
| Bookings and memberships | Player     | Turf owner   | Razorpay Route transfer to the owner's linked account |

**Route flow**

1.  At registration the owner supplies business and bank details. A
    Razorpay linked account is created through the Route API (composite
    onboarding creates the account and settlement destination together).

2.  A booking creates a Razorpay order with a transfer to that linked
    account.

3.  Razorpay settles the owner's share and sends a webhook.

4.  Commission, when introduced, is the part not transferred.

**Rules and cautions**

- Route requires activation on the platform's Razorpay account and has
  RBI compliance requirements. Get written confirmation of the exact
  flow from Razorpay, and have a CA or lawyer review the agreement and
  flow before launch.

- Owner KYC (legal name, business type, PAN, bank details and bank
  verification) is mandatory for payouts. Until it is done, the tenant
  shows payments as coming soon or offers pay-at-venue.

- Do not store raw bank account numbers. Keep the linked account ID and
  a masked last four digits only, and encrypt anything sensitive.

- The webhook is the source of truth. Verify signatures, make handlers
  idempotent, and run a nightly reconciliation per tenant.

- Late payment after a hold has expired: re-confirm if the slot is still
  free, otherwise refund automatically.

- Refunds require reversing the owner's transferred share, so refund
  policy and payment flow must match and be tested in test mode.

- Settlement timing, chargebacks and gateway fees (owner or player pays)
  must be stated in the owner agreement.

- Build the payment layer behind a gateway interface with two
  implementations: Route, and the owner's own Razorpay keys as a
  fallback.

- Keep subscription and booking payments in separate tables, handlers
  and reconciliation jobs. Payout readiness is a separate flag from
  subscription status.

- Pay-at-venue can be enabled per owner. Such bookings are unpaid until
  check-in and follow a deposit or no-show policy.

- GST: subscription invoices need GST, and booking invoices may need the
  owner's GSTIN, collected at registration.

## 15. Subscription lifecycle

| State                | Behavior                                                                                                                                                      |
|----------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Trial                | Optional, with full or limited access for a set number of days                                                                                                |
| Active               | Everything per plan                                                                                                                                           |
| Expiring soon        | Reminders at 30, 7 and 1 days with a Pay now link, plus an in-app banner                                                                                      |
| Grace period         | Configurable, for example 7 days, works normally with a warning                                                                                               |
| Expired or suspended | Owner access is read-only with data export. New online bookings pause. Existing confirmed bookings and member slots are honored and still settle to the owner |
| Renewed              | Reactivated at once, with dates extended from the old expiry                                                                                                  |

A daily scheduled job moves tenants through these states. Data is kept
for a retention period (for example 90 days) before archiving. Upgrades
apply immediately with a prorated or difference payment. Downgrades
apply at renewal, and an owner over the new limits keeps existing data
but cannot add more. Cancellation runs to the end of the paid period
without automatic refund, as stated in the terms. Offline payments can
be recorded manually as a fallback.

## 16. Data model (main tables)

- **Platform:** tenants, tenant_users (role), plans, plan_features,
  tenant_subscriptions, subscription_payments, tenant_payment_accounts
  (linked account ID, KYC status, masked bank details, commission),
  feature_flags, settings (scope, key, JSONB value), platform_settings,
  support_audit_logs

- **Per tenant:** venues, grounds, ground_parts, sports,
  ground_sport_prices, booking_settings, closed_dates, bookings (type:
  ONLINE, WALKIN, MEMBERSHIP, TOURNAMENT, BLOCK), booking_parts (part,
  time range, active flag, overlap constraint), booking_payments,
  refunds, membership_plans, memberships, tournaments, tournament_teams,
  coupons, notifications, audit_logs

- **Customers:** users (one account per phone or email across the
  platform) with tenant_customers so each owner sees only their own
  customers

Every tenant table has tenant_id, indexed and covered by Row-Level
Security.

## 17. Database management

- **Local:** PostgreSQL in Docker with a named volume. Several fake
  tenants with very different configurations are seeded. Inspect with
  DBeaver or pgAdmin. Removing the volume deletes all local data.

- **Production:** PostgreSQL on the VPS, listening only on localhost or
  the private Docker network, never on the public internet. Separate
  database users for the app, migrations and read-only reporting.
  PgBouncer when connections grow.

- **Schema changes only through Alembic migrations**, run on deploy and
  kept backward compatible. Starter data (plans, sports catalog,
  blueprints) comes from seed scripts. Database files are never copied
  between environments.

- **Backups:** daily dump, off-server copies with rclone, point-in-time
  recovery with pgBackRest, and Hostinger snapshots. Restore drills
  before launch and monthly afterwards.

- **Operations:** indexes on part and time range, slow-query monitoring,
  autovacuum and disk alerts, a staging database with anonymized data,
  and per-tenant data export and deletion on termination.

## 18. Deployment on Hostinger

- A KVM VPS running Ubuntu (not shared hosting). Start with 2 to 4 vCPU
  and 8 GB RAM.

- Docker Compose runs caddy, api, worker, beat, postgres, redis and web.

- Cloudflare free plan in front for DNS, wildcard subdomains, DDoS
  protection and caching.

- Hardening: SSH keys only, firewall allowing only ports 22, 80 and 443,
  fail2ban, automatic security updates, restart policies, and secrets
  kept out of Git.

- Environments: local, staging and production. GitHub Actions runs
  tests, then deploys by SSH.

- Scale path: move PostgreSQL to its own server first, then run several
  API replicas behind a load balancer.

- A single VPS is a single point of failure. Maintain a status page, a
  documented recovery plan, and an uptime commitment that matches
  reality.

## 19. Security and compliance

- OTP login with JWT and refresh tokens, rate limiting, input
  validation, HTTPS only, CORS rules

- Strict tenant isolation through Row-Level Security plus automated
  isolation tests in CI

- Encrypted secrets and gateway data, secrets rotation, dependency
  scanning and patching

- Role-based permissions and audit logs for price changes, refunds,
  impersonation and manual cancellations

- Legal pages: Terms of Service, Privacy Policy, refund policy templates
  and an owner data-processing agreement

- Data protection obligations under India's DPDP Act and GST handling
  for subscription and booking invoices. A lawyer and CA should review
  these.

## 20. Notifications and reports

- **Notifications:** booking confirmation, payment failure, hold expiry,
  reminders before the slot, membership and subscription expiry alerts.
  Channels are email and push at first, with WhatsApp and SMS later.
  Templates are configurable per tenant.

- **Owner reports:** revenue per ground and sport, utilization, peak
  hours, member versus walk-in share, refunds and payouts.

- **Platform reports:** active tenants, bookings and gross volume,
  recurring revenue, churn, expiring subscriptions, usage against
  limits.

## 21. Testing and quality

- Unit and integration tests for pricing, availability, holds,
  memberships, tournaments and subscription states

- Concurrency tests where two players request the same slot at the same
  moment

- Payment tests in Razorpay test mode: success, failure, late payment,
  duplicate webhooks, refunds with reversals

- Tenant isolation tests where tenant A must never read tenant B, run
  against at least three seeded tenants with different configurations

- End-to-end tests with Playwright, load tests before launch, and a
  backup restore drill

## 22. Build phases

| Phase                       | Scope                                                                                                                                                       |
|-----------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------|
| 1\. Foundation              | Repository, Docker, tenancy with Row-Level Security, auth and roles, migrations, plans, features, subscriptions and payment-account tables, isolation tests |
| 1b. Configuration framework | Settings layers and validation, entitlements, blueprints and provisioning, theme and labels API, super admin config screens                                 |
| 2\. Tenant setup            | Sports, venues, grounds, parts, prices, booking window, closed dates, branding                                                                              |
| 3\. Booking core            | Availability, quote, hold, payment gateway interface (Route and own keys, test mode), webhook, notifications, web booking site                              |
| 4\. Owner admin panel       | Calendar, walk-ins, blocks, refunds, invoices, reports, payout view                                                                                         |
| 5\. Memberships             | Plans, conflict check, bulk booking creation, pause, release, renewal                                                                                       |
| 6\. Tournaments             | Availability check, blocking, public page, registration                                                                                                     |
| 7\. Mobile app              | Customer app first, then staff screens and push notifications                                                                                               |
| 8\. SaaS layer              | Subscription lifecycle job, reminders, renewal payments on the platform account, owner Subscription page, super admin customer table and analytics          |
| 9\. Launch                  | Hardening, load and security tests, Razorpay Route activation and legal review, pilot with one to three turf owners, then public launch                     |
| 10\. Later                  | Peak and weekend pricing, coupons, QR check-in, WhatsApp, waitlist, white-label apps, custom domains, instalment memberships, self-signup                   |

Sequencing advice: put a pilot turf owner live as early as phases 3 and
4. Real feedback will reshape later phases and show what owners will pay
for.

## 23. Risks and mitigations

- **Tenant data leakage:** Row-Level Security, isolation tests and code
  review.

- **Money handling and compliance:** Route activation, written
  confirmation from Razorpay, professional review, a gateway fallback
  mode.

- **Single server outage:** backups, monitoring, recovery plan, scale
  path.

- **Scope creep:** phased releases and a pilot-first approach.

- **App store delays:** API versioning, minimum app version check,
  buffer in the schedule.

- **Support load at a low price:** onboarding checklist, in-app help,
  written support terms, setup fee.

- **Over-configuration:** add settings only when clients ask, with
  sensible defaults so a client can go live by filling a handful of
  fields.

## 24. Open decisions

1.  Commission per booking at launch, or subscription only?

2.  Who bears gateway fees: the owner or the player?

3.  Is pay-at-venue allowed at launch?

4.  Should name and logo changes need super admin approval?

5.  Email OTP or phone OTP at launch (phone costs money per SMS)?

6.  Mobile framework: React Native (recommended) or Flutter?

7.  Whole-ground pricing: rate times parts, or a separate whole-ground
    price?

8.  Cancellation and refund policy defaults (owners can change them)?

9.  Platform name, domain and brand

10. India only at launch (rupees, IST, GST, Razorpay)?

## 25. Next step

Review and mark up this document, settle the open decisions, then begin
Phase 1: repository structure, Docker setup, tenancy models with
Row-Level Security, the configuration framework and the first
migrations.