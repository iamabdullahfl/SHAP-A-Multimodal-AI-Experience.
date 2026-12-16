# SHAP — Vercel-native multimodal AI workspace

SHAP is a Next.js application with same-origin API routes, a Neon PostgreSQL data layer, configurable AI provider adapters, private object storage, and a Vercel Queues-based agent runtime. Application API routes and the agent consumer are deployed in the same Vercel project. AI inference is provided by Groq and Cloudflare Workers AI; persistent application data is stored in Neon PostgreSQL; private media storage uses Vercel Blob.

## Product and design

SHAP combines persistent AI chat, image creation/editing, audio transcription and speech synthesis, an asset library, versioned workspace agents, multi-step missions, multi-agent delegation, and a human-visible execution trace. The interface follows the standards in `DESIGN.md`.

Brand colors:

- Indigo `#5752DC`: global identity, navigation and primary actions.
- Signal Teal `#087F8C`: creative/agent accent for Creative Studio, generation and mission execution.

## Current server integrations

- Same-origin `/api/v1/*` routes; no external FastAPI endpoint is required for the main application.
- Server-only environment variable access in `lib/server/env.ts`.
- Neon PostgreSQL connection pooling through `pg`.
- Automatic PostgreSQL schema initialization during Vercel's `vercel-build` step. The migration runner uses a direct Neon connection, a PostgreSQL advisory lock, checksums, and a migration ledger. It creates the 57-table baseline, ten integrity triggers, and all additive SHAP objects on first deployment; later deployments apply only new migrations.
- Password registration/login, scrypt password hashing, opaque HTTP-only sessions, session revocation and optional Resend password-reset email.
- Persisted conversations/messages and streaming chat using Groq through the official Responses API (`XAI_API_KEY`, default model `openai/gpt-oss-120b`), including Responses API tool calling for agents.
- Image generation and reference-image editing using Cloudflare Workers AI FLUX.2 Klein 4B (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`), with generated image persistence in private Vercel Blob storage.
- Optional Cloudflare Workers AI audio transcription and speech synthesis routes.
- Workspace-scoped private Vercel Blob uploads, PostgreSQL asset metadata and authenticated same-origin download routes.
- Agent definitions and immutable versions, selected tool grants, persisted mission runs, bounded tool-calling execution, run events, tool traces, document/image artifact creation, and same-workspace child-agent delegation.
- Vercel Queues push consumer for resumable agent execution. Queue deliveries are at-least-once; the runtime uses PostgreSQL leases, checkpoints and idempotency guards.

## Database initialization and deployment

The original SQL Server DDL is retained at `database/NLP project schema.sql` as the historical source used to derive the PostgreSQL schema. SHAP does not connect to SQL Server. The deployable schema is under `database/postgres/migrations/`.

On the first Vercel deployment, the `vercel-build` script runs `npm run db:migrate` before `next build`. It creates the schema and tables automatically. You do not need to open the Neon SQL editor or create tables manually. Migration checksums prevent already-applied migrations from being silently changed, and a PostgreSQL advisory lock prevents concurrent builds from applying the same migration simultaneously.

Required database variables:

- `DATABASE_URL`: Neon pooled connection string used by application functions.
- `DATABASE_URL_UNPOOLED`: Neon direct connection string used by the migration runner. Prefer this for DDL and advisory locks.

The build intentionally fails if the database is not configured or a migration fails. This prevents deploying an application against a partially initialized schema. Do not remove the `vercel-build` script or override the Vercel Build Command with `next build` unless the migration command is explicitly retained.

## Important product boundaries

The application includes working provider adapters and API surfaces, but not every product surface represents a completed production capability. Video generation, 3D generation, full Sentinel policy evaluation and external dispatch, arbitrary code execution, full-duplex real-time voice, comprehensive usage/cost analytics, malware scanning and a broad independent penetration test remain outside the verified scope. Vercel Queues and private Blob must be validated with real Preview deployment tests. Do not treat configuration presence as proof that a provider or integration is operational.

## Requirements

- Node.js 22 or a Vercel-supported runtime compatible with the installed Next.js version.
- Neon PostgreSQL connected to the Vercel project.
- `XAI_API_KEY` for chat and agent reasoning (the value must be a Groq Console key; the variable name is intentionally retained).
- `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for image generation/editing and optional audio.
- A private Vercel Blob store connected to the project.
- Vercel Queues enabled/configured for the `shap-agent-runs` consumer.

See `docs/VERCEL-ENVIRONMENT-VARIABLES.md` for exact configuration.

## Local development

```powershell
npm install
Copy-Item .env.example .env.local
npm run db:migrate
npm run dev
```

Set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` from Neon in `.env.local`. Keep `.env.local` out of Git. `npm run db:migrate` creates the local development schema automatically.

## Validation

```powershell
npm test
npm run typecheck
npm run lint
npm run build
```

The migration/provider contract tests are local checks. A successful live Neon migration, Groq/Cloudflare API call, Vercel Queue delivery, Blob upload/download and browser end-to-end test must be verified in a connected Preview deployment before Production.

## Deploy to Vercel

1. Import the repository into Vercel and keep the project root at the repository root.
2. Connect the existing Neon database through Vercel Marketplace.
3. Confirm `DATABASE_URL` and `DATABASE_URL_UNPOOLED` are present for Preview and Production.
4. Put your Groq Console key in the existing `XAI_API_KEY` variable, then add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`; configure optional providers as needed.
5. Connect a **Private** Vercel Blob store and verify Queues availability.
6. Keep the Vercel Build Command at its default so the `vercel-build` script runs migrations before building Next.js.
7. Deploy a Preview. The first deployment creates the schema automatically. Verify `/health`, registration/login, chat, image generation, file upload/download, agent creation, mission launch, pause/resume/cancel and delegation.
8. Promote to Production only after Preview checks pass.

The supplied Python Qwen engine and notebook are retained under `backend/reference/`; model weights are not loaded into Vercel Node.js Functions.
