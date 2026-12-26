# NestJS Marketplace Backend

[![CI](https://github.com/aliashraftamim/nestjs-marketplace-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/aliashraftamim/nestjs-marketplace-backend/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-E0234E?style=flat-square&logo=nestjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=flat-square&logo=redis&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)

A production-style **two-sided marketplace backend**: buyers order, sellers sell,
admins moderate — with JWT auth and refresh-token rotation, an explicit order
state machine, Stripe Checkout with idempotent webhooks, real-time order status
over Socket.io, and Redis caching + rate limiting. Built the way I build
client backends that run in production, as a clean-room showcase.

## Features

- **Auth** — register/login, short-lived access tokens, rotating refresh tokens
  with reuse detection (replayed token revokes the session), role-based access
  (`BUYER` / `SELLER` / `ADMIN`)
- **Products** — seller CRUD with ownership checks, soft delete, Redis-cached
  public catalogue with write invalidation
- **Orders** — transactional creation with stock reservation, price snapshots,
  and an explicit state machine guarding every transition
- **Payments** — Stripe Checkout sessions; the **webhook is the source of truth**
  for "paid", verified by signature and made idempotent against Stripe retries
- **Real-time** — Socket.io `/orders` namespace, JWT-authenticated, emits
  `order:status` on every transition (including webhook-driven ones)
- **Uploads** — S3-compatible presigned URLs (AWS S3 / Spaces / MinIO), clients
  upload bytes directly to object storage
- **Admin** — user/order listing, product moderation, aggregate stats
- **Platform** — global validation, structured error responses, request logging,
  Redis rate limiting, health check, Swagger/OpenAPI docs, Docker + CI

## Architecture

```mermaid
flowchart LR
  Client[Web / Mobile client] -->|REST + JWT| API[NestJS API]
  Client <-->|Socket.io /orders| API
  API --> PG[(PostgreSQL<br/>Prisma)]
  API --> Redis[(Redis<br/>cache + rate limit)]
  API -->|Checkout session| Stripe[Stripe]
  Stripe -->|signed webhook| API
  API -->|presigned URL| S3[(S3-compatible storage)]
  Client -->|direct upload| S3
```

## Data model

```mermaid
erDiagram
  USER ||--o{ PRODUCT : sells
  USER ||--o{ ORDER : buys
  ORDER ||--|{ ORDER_ITEM : contains
  PRODUCT ||--o{ ORDER_ITEM : "ordered as"
  ORDER ||--o| PAYMENT : "paid via"
  USER {
    uuid id PK
    string email UK
    string passwordHash
    enum role "BUYER|SELLER|ADMIN"
    string refreshTokenHash "hashed, rotated"
  }
  PRODUCT {
    uuid id PK
    uuid sellerId FK
    int priceCents
    int stock
    enum status "ACTIVE|HIDDEN|REMOVED"
  }
  ORDER {
    uuid id PK
    uuid buyerId FK
    enum status "state machine"
    int totalCents
    string stripeSessionId UK
  }
  ORDER_ITEM {
    uuid orderId FK
    uuid productId FK
    int quantity
    int unitPriceCents "price snapshot"
  }
  PAYMENT {
    uuid orderId FK,UK
    enum status
    int amountCents
    string stripeEventId UK "idempotency"
  }
  WEBHOOK_EVENT {
    string stripeEventId UK "processed events"
    string type
  }
```

## Quickstart

```bash
docker compose up --build        # app + PostgreSQL + Redis, migrations auto-run
npm install && npm run db:seed   # demo users + products (password: password123)
open http://localhost:3000/docs  # Swagger UI
```

Demo accounts after seeding: `admin@example.com`, `seller@example.com`,
`buyer@example.com` — all with password `password123`.

Without Docker: copy `.env.example` to `.env`, point `DATABASE_URL`/`REDIS_URL`
at your own Postgres/Redis, then `npm install && npx prisma migrate deploy &&
npm run db:seed && npm run start:dev`.

## API overview

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/register` · `POST /auth/login` · `POST /auth/refresh` · `POST /auth/logout` |
| Products | `GET /products` (public, cached) · `GET /products/:id` · `POST/PATCH/DELETE /products` (seller) |
| Orders | `POST /orders` · `GET /orders/mine` · `GET /orders/:id` · `PATCH /orders/:id/status` (seller) · `POST /orders/:id/cancel` |
| Payments | `POST /payments/orders/:orderId/checkout` · `POST /payments/webhook` (Stripe) |
| Uploads | `POST /uploads/presign` (seller) |
| Admin | `GET /admin/users` · `GET /admin/orders` · `GET /admin/stats` · `PATCH /admin/products/:id/moderate` |
| Health | `GET /health` |

Real-time: connect to the `/orders` Socket.io namespace with
`auth: { token: <accessToken> }`, emit `join-order` with an order id, and
listen for `order:status` events.

## Design decisions

**Order state machine.** Every status change — seller action, buyer cancel,
Stripe webhook — goes through one transition map
(`src/orders/order-state-machine.ts`). An order can never skip payment or move
out of a terminal state, and the rules live in exactly one place with unit
tests, instead of being scattered as `if` checks across controllers.

**Webhook idempotency.** Stripe delivers webhooks at-least-once. Each event id
is inserted into `WebhookEvent` inside the same transaction that marks the
order paid; a retried delivery violates the unique constraint and aborts
cleanly. The browser redirect is never trusted as proof of payment.

**Refresh-token rotation with reuse detection.** Only the hash of the current
refresh token is stored. Each refresh rotates it; presenting an old token
means it was replayed, so the session is revoked and the user must log in
again. Access tokens stay short-lived (15 minutes by default).

**Stock reservation in a transaction.** Order creation checks stock, decrements
it, snapshots prices onto order items, and creates the order atomically — two
buyers cannot both buy the last unit, and later price edits never rewrite an
existing order. Cancellation restores stock.

**Redis fails open.** Cache and rate limiting are best-effort: if Redis is
unavailable the API keeps serving (uncached, unthrottled) instead of going
down with its cache. The catalogue cache is invalidated on every product write.

**Money in minor units.** Prices and totals are integer cents end to end —
no floating-point money anywhere.

## Project structure

```
src/
  auth/        JWT auth, refresh rotation, role guards wiring
  products/    seller CRUD + Redis-cached public catalogue
  orders/      order flow + state machine (order-state-machine.ts)
  payments/    Stripe Checkout + idempotent webhook handling
  realtime/    Socket.io gateway for order status
  uploads/     S3-compatible presigned uploads
  admin/       moderation + stats endpoints
  common/      guards, decorators, exception filter, logging
  prisma/      PrismaService (global)
  redis/       fail-open Redis wrapper (cache + rate limit)
prisma/        schema, migrations, seed
test/          e2e smoke tests (infrastructure mocked)
```

## Testing

```bash
npm test          # unit: order state machine + auth (rotation, reuse, role safety)
npm run test:e2e  # e2e: health, public catalogue, auth guard, validation
npm run lint && npm run typecheck && npm run build
```

CI (GitHub Actions) runs all of the above against real PostgreSQL and Redis
service containers, including `prisma migrate deploy`.

## Configuration

All configuration is environment-driven — see `.env.example` (dummy values
only). Stripe and S3 features return `503` with a clear message until real
test-mode keys are provided; everything else runs without them.

## Roadmap

- BullMQ job queue for emails/notifications
- Seller payouts via Stripe Connect
- Full-text product search (Postgres `tsvector`)
- OpenTelemetry tracing

## License

MIT — see [LICENSE](LICENSE).
