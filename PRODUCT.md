# SHAP — Product context

## Product
SHAP is a multimodal AI workspace for individuals, developers, researchers and teams. It combines persistent conversations, image/audio workflows, configurable agents, multi-step missions, a private asset library, workspace administration, provider integrations and human-visible execution control.

## Product promise
A single workspace where people can think, create, delegate and inspect what AI systems actually did.

## Core surfaces and implementation state

- **Overview:** workspace entry point, system readiness and actual persisted activity.
- **Chat:** PostgreSQL-persisted conversations/messages, streaming through Groq Responses API (`XAI_API_KEY`, default `openai/gpt-oss-120b`), message history, image attachments, retry and regeneration. Tool calling is implemented in the provider adapter for agents; standard chat does not silently enable tools.
- **Creative Studio:** real text-to-image generation and reference-image editing through Cloudflare Workers AI FLUX.2 Klein 4B (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`), with PostgreSQL media-job/asset metadata and private Vercel Blob storage. Audio transcription (Deepgram Nova-3) and English speech synthesis (Deepgram Aura-2) use Cloudflare Workers AI. Transcripts can be sent to Groq Chat for summarization, key-topic extraction, decisions and action-item analysis; this analysis is LLM-generated from the transcript, not native acoustic understanding. Image jobs currently run synchronously inside a Vercel Function and are subject to its duration limit. Video and 3D providers are not implemented.
- **Agents:** persisted agent definitions and immutable versions, server-side tool registry, selected tool grants and bounded Groq tool-calling.
- **Mission Control:** Vercel Queues push consumer, PostgreSQL checkpoints, run leases, execution steps/events/tool calls, retry, pause/resume/cancel and same-workspace child-agent delegation. Queue availability and delivery must be verified in a Vercel Preview deployment.
- **Library:** workspace-scoped asset metadata, private Vercel Blob storage, upload/download and generated artifacts. The Blob store must be connected to the Vercel project.
- **Sentinel:** workspace-scoped approval list and approve/deny decision recording are implemented. Complete policy authoring/evaluation, approval-gate creation, revalidation and external dispatch are not implemented; no consequential external actions should be exposed as though Sentinel is a complete control plane.
- **Models & Providers:** provider readiness based on server-side environment-variable presence. This is not a live credential/model health check.
- **Usage & Activity:** PostgrePostgreSQL-backed 30-day summaries of recorded model requests and media jobs. Complete cost accounting, budget enforcement, provider cost analytics and a usage time-series chart are not implemented; the current summary is based only on recorded request/token/media rows and does not establish actual free-tier quota remaining.
- **Members & Roles:** PostgrePostgreSQL-backed workspace listing/creation/switching, member listing/removal, role changes, invitation creation/listing/acceptance. Invitation email delivery is optional through Resend; without it, an invitation URL is returned for manual sharing.
- **Audit Log:** PostgrePostgreSQL-backed audit-event listing and hash-chained audit writes for selected consequential operations. This is not yet a comprehensive audit capture of every operation.
- **Notifications:** PostgrePostgreSQL-backed notification list/read state; mission completion/failure/cancellation notifications are created by the queue consumer.
- **Settings:** application/workspace configuration; provider secrets remain in Vercel Environment Variables, never in browser forms.

## Non-negotiable product rules

1. Never represent a local preview or mock action as a completed AI operation.
2. Never fabricate usage, assets, approvals, conversation records, model status or agent execution.
3. Keep provider credentials server-side in Vercel Environment Variables; never expose them through `NEXT_PUBLIC_*`.
4. Scope user data and tools to the authenticated workspace and enforce authorization on the server.
5. Use durable queued work and PostgreSQL checkpoints for long-running agent missions; never rely on an open browser tab.
6. Design all queue consumers for at-least-once delivery and protect against duplicate side effects.
7. Treat provider calls without idempotency/status APIs as uncertain when an invocation is interrupted; do not blindly repeat chargeable operations.
8. The original SQL Server schema is retained as a historical source; the application uses the reviewed Neon PostgreSQL conversion and ordered migrations.
9. Keep the supplied Qwen engine as an optional reference integration; it is not executed inside normal Vercel Node.js Functions.

## Runtime boundaries

The application routes and agent queue consumer are part of one Vercel project. Neon PostgreSQL is the only application database; the Vercel build automatically initializes its schema using ordered migrations. Private media storage uses Vercel Blob Private Storage, served through authenticated same-origin routes. Chat and image inference use the user-configured Groq and Cloudflare providers.

Agent execution uses Vercel Queues directly, not the higher-level Workflow SDK. The queue trigger must be provisioned and tested in Vercel Preview. Each consumer invocation is bounded and checkpoints state between deliveries. Multi-agent delegation is same-workspace and depth-limited.

## Current limitations requiring separate implementation/verification

- Full Sentinel policy authoring/evaluation, approval-gate creation/revalidation and external dispatch.
- Video and 3D generation provider integrations.
- Arbitrary code execution or remote sandbox.
- Real-time bidirectional voice conversations.
- Comprehensive usage/cost analytics and full audit ingestion.
- Malware scanning/quarantine for uploaded documents.
- Image generation still runs synchronously and can approach Vercel function limits for slow providers or multiple variations.
- Live remote SQL tests, provider tests, Vercel Queue Preview verification and full browser E2E QA require the user's credentials and deployment.

These boundaries must remain visible in the product until the related implementation and tests are completed.
