# Valvelane

**Open-source, self-hostable, TypeScript-native webhook and event delivery infrastructure.**

Valvelane sits between external webhook providers (Paystack, Flutterwave, Stripe, Shopify, GitHub) and your backend applications—providing durable event ingestion, automatic retries, per-destination rate limiting, delivery logs, and one-click replay.

## Architecture
- `apps/api`: NestJS + Fastify backend (`main.ts` HTTP API & `worker.ts` BullMQ delivery workers)
- `apps/dashboard`: Next.js developer control panel
- `packages/shared`: Shared TypeScript enums and contracts

## Local Setup
1. Copy the environment template:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL and Redis:
   ```bash
   docker compose up -d
   ```
3. Install dependencies and build:
   ```bash
   pnpm install
   pnpm build
   ```

## License
Apache-2.0 — see [LICENSE](./LICENSE).
