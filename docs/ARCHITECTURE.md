# SHAP architecture — Vercel-first

## Deployment shape

SHAP is one Next.js App Router project. Browser code calls same-origin `/api/v1/*` routes. Server-side Route Handlers own authentication, PostgreSQL access, provider credentials, private asset access and job creation. Agent execution uses a Vercel Queues push consumer in the same project. No provider secret or database credential is exposed through a `NEXT_PUBLIC_*` variable.

```text
Browser
  └─ Next.js App Router on Vercel
       ├─ Server Components / Client workspace
       └─ Node.js Route Handlers (/api/v1/*)
            ├─ Neon PostgreSQL via pg
            ├─ Groq Responses API adapter (streaming + tools)
            ├─ Cloudflare Workers AI FLUX.2 Klein 4B adapter
            ├─ optional Cloudflare Workers AI audio adapter
            ├─ private Vercel Blob storage
            └─ Vercel Queues push consumer
                 └─ bounded resumable agent tool-calling engine
```

## Automatic schema initialization

`package.json` defines `vercel-build` as `npm run db:migrate && next build`. The migration runner uses the direct Neon connection (`DATABASE_URL_UNPOOLED`), a PostgreSQL advisory lock, per-migration transactions and SHA-256 checksums. It creates `public.shap_schema_migrations`, applies the nine ordered PostgreSQL migrations, and verifies 61 runtime tables (57 baseline plus four extension tables), ten integrity triggers and required additive tables. First deployment initializes the schema without manual SQL-editor work. Later deployments skip verified migrations and apply only new ones.

## Implemented server foundation

- `lib/server/env.ts`: server-only environment values and provider readiness.
- `lib/server/db.ts`: Neon PostgreSQL pool, parameter binding compatibility layer and explicit transaction client.
- `scripts/migrate.mjs`: serialized, checksum-protected PostgreSQL migration runner.
- `database/postgres/migrations/`: baseline schema, ten integrity triggers and additive application migrations.
- `lib/server/auth.ts` and `/api/v1/auth/*`: PostgreSQL-backed sessions, scrypt password hashes, registration/login/logout/reset.
- `/api/v1/chat/completions`: same-origin chat integration, streaming and PostgreSQL conversation/message persistence.
- `lib/server/providers/chat.ts`: Groq Responses API streaming and tool-calling adapter.
- `/api/v1/media/jobs`: Cloudflare Workers AI image generation/editing, private Vercel Blob storage and PostgreSQL media/asset metadata.
- `/api/v1/audio/*`: optional Cloudflare Workers AI transcription and speech synthesis.
- `/api/v1/assets/*`: private object upload/download with workspace authorization.
- `/api/v1/agents/*` and `/api/v1/missions*`: PostgreSQL-backed agents, mission execution, queue dispatch, checkpoints, pause/resume/cancel and delegation.
- `app/api/queues/agent-run/route.ts`: Vercel Queue push consumer.

## Deployment constraints and verification boundary

Vercel Node.js Functions are not a persistent Python process or GPU host. The supplied Qwen PyTorch engine is retained as reference material and is not loaded into these functions. Vercel Queues uses at-least-once delivery; the agent runtime uses leases, checkpoints and idempotency guards. Image generation remains a synchronous Route Handler and is subject to function execution limits.

Source-level PostgreSQL conversion and deterministic migration/provider contract tests do not prove a live Neon migration, provider request, Vercel Queue delivery or Blob operation. Those must be exercised in a connected Preview deployment. Sentinel policy authoring/evaluation and external dispatch, video/3D providers, full-duplex voice and comprehensive usage analytics remain incomplete.
