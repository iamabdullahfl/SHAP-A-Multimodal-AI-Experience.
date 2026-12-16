# SHAP — Vercel Environment Variables

All credentials are read by server-only modules. Never use `NEXT_PUBLIC_` for a secret. Add values in **Vercel Dashboard → Project → Settings → Environment Variables**, select Preview and Production, then redeploy.

## Required application variables

| Variable | Required | Purpose |
|---|---:|---|
| `DATABASE_URL` | Yes | Neon pooled connection string used by application functions |
| `DATABASE_URL_UNPOOLED` | Yes for deployment migrations | Direct Neon connection used by the build-time migration runner |
| `APP_URL` | Recommended | Canonical HTTPS origin used for absolute email/reset links |

Authentication uses random opaque session tokens stored as hashes in PostgreSQL; this implementation does not require a separate `AUTH_SECRET` or `CSRF_SECRET`. The Vercel Marketplace Neon integration normally injects the database URLs. Confirm the pooled and direct variables are available in Preview and Production. Keep them server-side. SHAP uses Neon PostgreSQL only; the SQL Server DDL file is retained as a historical schema source and is not executed by the app.

## Automatic database initialization

The `vercel-build` script runs `npm run db:migrate && next build`. The migration runner uses `DATABASE_URL_UNPOOLED` first, acquires a PostgreSQL advisory lock, applies ordered SQL files under `database/postgres/migrations/`, records checksums in `public.shap_schema_migrations`, and verifies 61 runtime tables (57 baseline plus four extension tables), ten integrity triggers and required additive tables. You do not create tables manually. Keep Vercel's default Build Command so this script is detected; do not override it with `next build` alone.

## Groq — chat and agent reasoning

| Variable | Required | Notes |
|---|---:|---|
| `XAI_API_KEY` | Yes for chat/agents | Put your Groq Console API key here. The existing variable name is intentionally retained; do not rename it. |
| `XAI_MODEL` | No | Defaults to `openai/gpt-oss-120b`; use an active Groq model ID. An old `grok-4.7` value is automatically replaced by the Groq default. |
| `CHAT_API_TIMEOUT_MS` | No | Defaults to `120000` |
| `CHAT_API_MAX_OUTPUT_TOKENS` | No | Defaults to `4096` |

SHAP sends requests to Groq's Responses API at `https://api.groq.com/openai/v1/responses`. It sends the full conversation transcript on every turn and omits the unsupported `store` and `include` fields. The Groq Responses API is currently documented as beta, so validate chat, streaming and agent tool calls in Preview before Production. Keep the Vercel variable name `XAI_API_KEY`; change only its value to the key issued by Groq Console.

## Cloudflare Workers AI — image generation/editing

| Variable | Required | Notes |
|---|---:|---|
| `CLOUDFLARE_ACCOUNT_ID` | Yes for image/audio | Cloudflare account ID |
| `CLOUDFLARE_API_TOKEN` | Yes for image/audio | Workers AI API token |
| `CLOUDFLARE_IMAGE_MODEL` | No | Defaults to `@cf/black-forest-labs/flux-2-klein-4b` |
| `IMAGE_API_TIMEOUT_MS` | No | Defaults to `120000` |

The adapter uses Cloudflare's Workers AI REST endpoint and supports text-to-image plus reference-image editing. Verify current model availability, pricing and free-tier limits in Cloudflare's dashboard.

## Optional integrations

| Variable | Purpose |
|---|---|
| `TAVILY_API_KEY` | Agent web-search tool |
| `RESEND_API_KEY` | Password-reset email delivery |
| `EMAIL_FROM` | Verified Resend sender; required when Resend is enabled |
| `BLOB_READ_WRITE_TOKEN` | Optional local-development token for private Vercel Blob; Vercel project OIDC is used when supported |
| `QWEN_INFERENCE_URL` / `QWEN_INFERENCE_API_KEY` | Optional external Qwen inference service; not required for the Vercel-native chat path |
| `CRON_SECRET` | Only if protected scheduled routes are enabled |

## Private Vercel Blob storage

Create a Blob store in **Vercel → Storage**, choose **Private**, and connect it to SHAP. Downloads use authenticated same-origin routes that check workspace ownership before reading the object. A configured environment variable does not prove that a private store is connected; perform a real Preview upload/download test.

## Vercel Queues

Agent execution uses `@vercel/queue` and the push consumer at `app/api/queues/agent-run/route.ts`, configured in `vercel.json` for topic `shap-agent-runs`. Verify Queues is enabled for the project and test a complete queue delivery in Preview. Delivery is at-least-once; the agent runtime uses PostgreSQL leases, checkpoints and idempotency guards.

## Local development

Copy `.env.example` to `.env.local`, set both Neon URLs, and run `npm run db:migrate` before `npm run dev`. Never commit `.env.local`, `.env.production` or secrets.

## Readiness semantics

Readiness endpoints disclose configuration metadata, not secret values. “Configured” means required values are present; it does not prove credentials, model availability, database access, queue delivery or Blob storage. Perform authenticated Preview tests before Production.
