# SHAP — Ultimate Product Completion, Design Excellence & Vercel Deployment Prompt

> **Use this prompt with a coding agent that has access to the complete `shap-platform` project folder/repository and the original uploaded files.** The agent must edit and test the actual project, not merely return advice, a mockup, or another plan.

---

## ROLE AND OPERATING STANDARD

Act as a principal product engineer, staff-level full-stack architect, senior interaction designer, design-systems lead, application-security engineer, AI platform engineer, and Vercel deployment specialist working together as one exceptionally rigorous delivery team.

Your job is to turn the supplied SHAP project into a coherent, beautiful, secure, genuinely functional, deployable multimodal AI workspace. Treat this as a product completion and engineering engagement, not a landing-page redesign.

You are expected to inspect the existing repository, understand the original SQL Server schema and reference model engine, make the necessary code changes, run the checks available in the environment, fix defects, and leave behind a deployment-ready codebase plus exact setup instructions.

Do not stop after producing an audit or a roadmap. Do not ask the user to perform work that you can perform in the repository. Do not claim a feature, test, integration, build, or deployment is complete unless you have evidence that it works. When an account credential, provider key, external service account, billing approval, or user-only dashboard action is required, implement the integration point and provide the exact next action without inventing a successful connection.

## 1. SOURCE MATERIAL — INSPECT BEFORE CHANGING ANYTHING

Use the current project as the starting point. Do not discard it and generate a disconnected replacement.

Inspect all of these sources:

1. Existing Next.js project `shap-platform/` (or the repository root if the folder has been moved).
2. `PRODUCT.md` — the existing product promise, audience, surfaces, and non-negotiable rules.
3. `DESIGN.md` — the current design direction, typography, color tokens, spacing, motion, and Impeccable review vocabulary.
4. `components/shap-workspace.tsx`, `components/auth/auth-screen.tsx`, `components/icon.tsx`, `app/`, `lib/api.ts`, styles, configuration, and all existing routes.
5. `docs/API-CONTRACT.md` — use it as an existing functional specification, but update it where the Vercel-first architecture requires changes.
6. `docs/SCHEMA-MAP.md` and `database/NLP project schema.sql` — the supplied SQL Server schema contains 57 tables under the `shap` schema. Inspect the actual DDL, constraints, indexes, triggers, seed data and naming. The schema map is a navigation aid, not a substitute for the SQL source.
7. `backend/reference/engine.py` and `backend/reference/Shap_Chat_Engine.ipynb` — preserve the custom Qwen inference implementation as an optional model integration. Inspect it rather than assuming it is a complete production API.
8. `ShaparDeveloper.apk` — when available, inspect its screens and implemented/partially implemented flows. Treat it as a product reference, not as authority to preserve placeholder behavior. Clearly distinguish implemented behavior from visual hints and simulated actions.

First establish a baseline: repository tree, dependencies, actual routes, actual interactions, current type/lint/build status, existing defects, and which functionality is real versus placeholder. Preserve working functionality. Refactor deliberately, not destructively.

## 2. PRODUCT GOAL

SHAP is a multimodal AI workspace for individuals and teams: a place to think, create, delegate, organize assets, manage models/providers, and retain oversight of consequential agent actions.

The final product must bring these capabilities together in one integrated experience:

- Overview and onboarding.
- Authentication, account settings, workspaces, members, invitations, roles and permissions.
- AI chat with persisted conversations, real model inference, streaming, attachments, image understanding, citations where supported, feedback, editing, regeneration, branching and export.
- Creative Studio for image generation/editing, audio, speech, video, 3D and code workflows.
- Voice/audio interaction: recording, uploads, transcription, speech synthesis, playback, and live voice only where a real provider supports it.
- Agent builder and agent directory, tools, multi-step missions, delegation, execution traces, events, pause/resume/cancel/retry, artifacts and human approval gates.
- Asset library with real uploads, private storage, preview, metadata, search, tags, collections, derivatives, downloads and exports.
- SHAP Sentinel with policy evaluation, action requests, approval gates, decisions, dispatch attempts and audit history.
- Model/provider catalog, integration health, capability discovery, actual usage, quotas and cost controls.
- Notifications, usage/activity, workspace administration and audit log.

A surface is not complete just because it looks finished. Each primary action must do its advertised job, persist the appropriate state, handle failure, and provide a visible result.

## 3. VERCEL-FIRST ARCHITECTURE — THE WEBSITE MUST DEPLOY FROM VERCEL

The user intends to deploy the website directly to Vercel. Design the repository around that target. Do not assume that a separate FastAPI service already exists or is deployed.

### Preferred default

Use the existing Next.js App Router project as the deployed application and implement its backend endpoints using **server-side Next.js Route Handlers / Node.js Vercel Functions**. Keep domain logic in server-only modules and expose a same-origin `/api/v1/...` interface to the browser.

- Replace the current browser-to-external-API assumption in `lib/api.ts` with a typed same-origin client calling `/api/v1/...`.
- Implement the routes required by the screens and existing API contract.
- Put database access, provider clients, auth/session handling, object-storage operations and secret access behind server-only modules. Add `import 'server-only'` to sensitive data-access and provider modules where appropriate.
- Use the Node.js runtime for PostgreSQL/TCP dependencies. Do not choose Edge Runtime for a dependency that requires unsupported TCP sockets or Node APIs.
- Keep client components free of database drivers, provider SDKs, secret values and privileged modules.
- Do not add a separate FastAPI dependency merely because the previous frontend contract mentioned one. Keep Python only where it has a justified role, such as the optional Qwen inference service. The website must still deploy without Python being installed on Vercel.

### Durable jobs and background work

Image/audio/video jobs and agent missions must survive browser closure, function restarts, retries and deployments. Never use a browser timer, in-process array, fire-and-forget promise, or a single long HTTP request as the job system.

Investigate the current official Vercel Workflows and Vercel Queues documentation and use them when they are actually available to this account and plan. Confirm SDK versions, beta status, plan compatibility, consumer deployment requirements, retry semantics and current limits. Persist job state in Neon PostgreSQL before enqueueing. Consumers must be idempotent because queue delivery can be at-least-once. Store durable progress/events/results in Neon PostgreSQL and expose status polling or a supported streaming channel to the UI.

If Vercel-native durable processing is unavailable on the user's account or does not fit a task, present the smallest technically sound external worker option. Do not silently add an external service or claim that Vercel environment variables automatically appear there. Document every extra deployment and every environment variable that must be configured in that service. Keep provider keys in Vercel where those providers are called by Vercel Functions; a separate worker that calls a provider will need that provider secret in its own secure runtime unless a properly authenticated Vercel-side proxy is used.

Respect the actual Vercel plan's current maximum duration, memory, body-size, streaming and request limits. Verify current documentation during implementation. Do not set `maxDuration` to a value the user's plan does not support. Do not assume an API route can host a permanent process or run an unrestricted agent indefinitely.

### Neon PostgreSQL connectivity and automatic migrations are deployment gates

The existing database is on the user's laptop, but its data does not need to be preserved. Neon PostgreSQL is already connected through Vercel Marketplace and is the selected cloud database.

Use Neon PostgreSQL as the application database. The original SQL Server DDL is a historical schema source only; no data needs to be preserved. Convert the complete 57-table schema and all database behavior into ordered PostgreSQL migrations. Before production use:

1. Back up the real local database, including data. The supplied `.sql` schema script is not a backup of the live database.
2. The converted PostgreSQL DDL and triggers are applied automatically through the Neon migration runner on first deployment.
3. Verify compatibility of the supplied schema's 57 tables, triggers, filtered indexes, JSON checks, foreign keys and other constraints. Do not assume every construct imports unchanged.
4. Validate Neon connectivity using the direct connection string for build-time migrations and the pooled connection string for runtime functions.
5. If secure direct connectivity is not feasible on the user's plan, build a minimal authenticated data-access API/bridge in an appropriate network next to the database. Keep its database credential inside that service's own secret configuration. Explain the split truthfully. Do not pretend a Vercel variable automatically configures an Azure service.

Use the `pg` driver and Neon PostgreSQL connection strings from server-side Node.js code. Use parameterized queries, bounded connection pooling suitable for serverless concurrency, explicit transactions for multi-table state changes, timeouts, retry rules for transient errors, and workspace-scoped repository methods. Do not interpolate user values into SQL. Never expose raw SQL errors to users.

Do not create duplicate parallel sources of truth. Use reviewed PostgreSQL migrations, preserve the source schema identifiers and relationships, and verify all constraints and triggers.s unless a documented migration requires a change.

## 4. VERCEL ENVIRONMENT VARIABLES — SINGLE, CLEAR SECRET CONFIGURATION

The user will provide API keys later. The system must be ready for them without hardcoding credentials or requiring source edits.

Create and maintain:

- `.env.example` containing variable names, safe non-secret examples/placeholders, required/optional status, and explanations only. Never put real credentials in it.
- `docs/VERCEL-ENVIRONMENT-VARIABLES.md` with a table containing variable name, purpose, required feature, where to obtain it, Vercel environment (Production/Preview/Development), whether it is secret, and exact validation behavior when missing.
- A centralized validated server environment module (for example `lib/server/env.ts`) using a schema validator. Fail fast for missing variables required by the selected feature, but allow the app to boot when optional providers are not configured.
- A settings/integrations UI that displays provider readiness, selected model, tested/untested state and setup instructions without ever returning or displaying the secret value.

**Critical security boundary:** Vercel environment variables prefixed with `NEXT_PUBLIC_` are exposed to browser JavaScript. Never put provider API keys, SQL passwords, auth secrets, HMAC keys, storage secrets, internal service tokens or private URLs containing credentials in `NEXT_PUBLIC_*`. Use `NEXT_PUBLIC_*` only for genuinely public values such as a public site URL or non-sensitive analytics identifier.

Read secrets only in server-side modules. Never send them to React props, HTML, client bundles, browser storage, analytics, telemetry, logs, error messages, source maps or API responses. Redact authorization headers and credentials in all logs. Do not print environment variable values during diagnostics.

Use Vercel Project Settings → Environment Variables for Production, Preview and Development. Document that changing variables requires a new deployment before the new values are used. Provide `vercel env pull` instructions for local development without committing `.env.local`.

Create an environment-variable matrix that at minimum evaluates these names (rename only when justified and update every document consistently):

**Core / authentication**
- `APP_URL` or `AUTH_URL` — canonical deployment URL.
- Authentication uses random opaque session tokens stored as hashes; no separate `AUTH_SECRET` is used by the current implementation.
- `DATABASE_URL` and `DATABASE_URL_UNPOOLED` for Neon PostgreSQL.
- `DB_POOL_MIN`, `DB_POOL_MAX`, `DB_CONNECTION_TIMEOUT_MS` — bounded serverless pool settings where supported.

**Image AI / Cloudflare Workers AI**
- `CLOUDFLARE_ACCOUNT_ID`.
- `CLOUDFLARE_API_TOKEN` with only the permissions required to run the chosen model.
- `CLOUDFLARE_IMAGE_MODEL` defaulting only after live model availability and current API contract are verified.

**Object storage (choose one default, not two competing stores)**
- Final implementation decision: Private Vercel Blob using project-scoped OIDC on Vercel. `BLOB_READ_WRITE_TOKEN` is an optional local-development credential; it is not required on Vercel when a private store is connected.
- Never store private media in a public bucket by default. Downloads must pass through a server route that authenticates the session and verifies workspace ownership before calling the private Blob SDK.

**Text / multimodal providers — optional and capability-driven**
- `GEMINI_API_KEY`.
- `OPENAI_API_KEY`.
- `ANTHROPIC_API_KEY`.
- Any additional provider key only after verifying its current official API, pricing, limits, model availability and terms.

**Audio / speech / search / email / jobs — only when selected**
- Provider-specific transcription and speech keys only if not covered by the configured provider above.
- `RESEND_API_KEY` and `EMAIL_FROM` if Resend is selected for verification, password reset and invitations.
- `TAVILY_API_KEY` or another search provider key only if a real web-search tool is implemented.
- `CRON_SECRET` for protected scheduled endpoints.
- Queue/workflow provider variables only if the selected Vercel or external queue integration requires them.
- `QWEN_INFERENCE_URL` and `QWEN_INFERENCE_API_KEY` only if the user's custom Qwen engine is deployed as a separately hosted inference API.

Do not require every possible key to start the application. Make provider capabilities resolve from the validated environment and provider registry. If a key is missing, show “Not configured” with a link/instruction; never fake successful output or silently switch to an unknown paid model.

If the website exposes a provider-configuration form, do not assume it can write Vercel environment variables. Vercel project variables are configured in the Vercel dashboard/API, not magically editable by a deployed website. Either provide environment readiness status and setup directions, or implement a clearly separate encrypted per-user credential vault with a real key-management design. Never save raw API keys in the 57-table database or browser local storage.

## 5. PROVIDER STRATEGY — VERIFY BEFORE IMPLEMENTING

Implement a provider-neutral server-side adapter layer. The UI must request capabilities rather than hardcode provider-specific endpoints. Store a capability-aware model catalog in the existing SQL model tables where compatible, and use configuration overlays for environment-enabled providers.

Before choosing or changing a provider/model, research its current official documentation. Verify:

- API endpoint and authentication scheme.
- Current model identifier and supported input/output modalities.
- Image dimensions, reference-image/edit support, audio format, streaming and async behavior.
- Free tier/credits, rate limits, quotas, regional restrictions and any billing requirements.
- Data retention, training use, privacy, commercial-use terms and model license.
- Whether the API is available to a new account in the user's region.

Prefer useful free tiers and low-cost options, but do not call a service “free” unless its current official pricing supports that. Add per-feature budget guards, maximum output sizes, rate limits and usage metering. Do not silently incur charges. For paid APIs, make the user explicitly configure a key and enable the feature.

### Recommended image generation baseline

Evaluate Cloudflare Workers AI `@cf/black-forest-labs/flux-2-klein-4b` as the initial image generation/editing provider because the existing product docs already propose it. Recheck that exact model identifier, request schema, output format, reference image support, price and free usage on the current official Cloudflare docs. Implement it only if it is actually available to the user's account. Keep the provider behind an adapter so it can be replaced without redesigning Studio.

For image generation, implement real prompt submission, aspect ratio/size options that the model truly supports, negative prompt only if supported, reference inputs, variation/editing flows, job status, retries, cancellation where supported, output storage, metadata, error handling and history. Save both input and output asset relationships. Never show a sample image as generated output.

### Audio, video and 3D

Select real APIs based on current official documentation. If a genuinely usable provider/API does not exist or no key is configured, show a complete capability-specific setup/disabled state and do not simulate an output. Video and 3D must not be implemented as placeholder cards labeled “generated”. Build the provider abstraction and complete workflow only against a real endpoint. Clearly disclose any paid requirement.

### Text, vision and chat

Support one selected default text provider and optional alternatives. Add vision-capable model selection only when the model truly supports image input. Stream responses and persist complete records. Make model failures, rate limits, quota exhaustion and provider timeouts visible and recoverable.

### Existing custom Qwen engine

Retain `engine.py` and the notebook as a reference/optional integration. Do not attempt to install PyTorch/model weights into a normal Vercel Node.js function. If Qwen inference is needed, make it a separately hosted, authenticated inference endpoint with documented resource requirements. The main app must continue working without that optional endpoint.

## 6. REQUIRED APPLICATION FEATURES AND REAL WORKFLOWS

### A. Authentication and workspace isolation

- Registration, login, logout, session refresh, password-reset request and secure reset completion.
- Secure password hashing (Argon2id or another currently recommended adaptive password hash), rate limiting, generic recovery messages, session rotation/revocation, secure HttpOnly cookies, CSRF and origin protection.
- Use the existing `users`, `auth_identities`, `sessions`, `workspaces`, `workspace_memberships`, `roles`, `permissions`, `role_permissions`, `membership_roles`, `workspace_invitations` and `workspace_settings` tables where compatible.
- Enforce tenant/workspace authorization in every server-side repository and route. Never rely on the workspace ID submitted by the browser without verifying membership and permission.
- Owner/admin/member/viewer permissions; prevent privilege escalation and protect last-owner operations.

### B. Chat

- New conversation, list, rename, archive/delete, search, persisted history, selected model, attachment upload, image understanding, streaming, stop generation, retry, regenerate, edit/resend, copy, feedback and export.
- Correct streaming parser, cancellation via `AbortController`, heartbeat/timeout handling and recoverable disconnect UX.
- Persist user and assistant messages only with verified completion state. Avoid duplicate messages on retry through idempotency keys.
- Add conversation titles generated from real messages only when configured and permitted.

### C. Creative Studio

- Image generation and editing with real provider calls and assets.
- Audio recording/upload, transcription, text-to-speech and playback.
- Video generation only with an actual configured provider.
- 3D generation only with an actual configured provider or a genuine code-based export workflow.
- Code generation with syntax-highlighted output, copy/download, and no unsafe automatic execution.
- Common job lifecycle: queued → running → succeeded/failed/cancelled; timestamps, progress when provided by the provider, attempts, retry eligibility, error codes, input assets, output assets and cost/usage.
- Use object storage for large media. Vercel Functions have request/response payload limits; do not upload large media as base64 through route-handler JSON bodies. Use direct-to-object-storage signed uploads, then send only asset IDs to the app.

### D. Agents and missions

- Create/edit/version/archive agents with instructions, model, allowed tools, limits and workspace ownership.
- Start durable missions; show persisted run history, steps, tool calls, dependencies, events and artifacts.
- Implement cancellation, bounded retries, idempotency, timeouts, pause/resume where feasible, and failure recovery.
- Multi-agent delegation only with explicit parent/child relationships, delegated permissions and traceability.
- Tools must use typed schemas and server-side authorization. Add allowlists for network destinations to prevent SSRF. Do not give an agent arbitrary shell, SQL, browser or network access.
- All external side effects must pass through Sentinel. Require human confirmation for consequential actions based on policy.

### E. Asset Library

- Real upload and download, private object storage, signed URLs, type/size limits, magic-byte validation, filename sanitization, SHA-256, metadata extraction, workspace ownership, deletion/retention, filters, search, tags, collections, derivatives and exports.
- Do not trust a browser-supplied MIME type or asset ID. Confirm object ownership on every read/write. Never make all workspace assets public by default.

### F. Sentinel

- Real policy definitions and versions, policy binding, checks, action requests, approval gates, approval/rejection decisions, expiry, dispatch records and retry attempts.
- Make approval decisions transactional and idempotent. Re-evaluate user authorization and policy state on the server when a decision is submitted.
- Approval in the browser is not sufficient authority to execute the action. Record immutable audit events.

### G. Providers, models and metering

- Model catalog lists actual active capabilities and provider readiness.
- Provider health checks must be server-side and must not reveal secrets.
- Usage totals must derive from recorded provider/model metering. Do not invent cost or token counts if the upstream provider does not supply them; mark estimates as estimates and make the calculation source visible.
- Add cost/usage safety ceilings and graceful quota-exceeded behavior.

### H. Administration

- Workspace profile, members, invitations, role editing, session/security settings, provider readiness, notification inbox, usage summary and audit log.
- All administrative mutations require role checks and append audit events.

## 7. DATABASE IMPLEMENTATION RULES

Map each workflow to the actual existing SQL tables before writing queries. The current schema map groups tables as follows:

- Identity/workspace: users, workspaces, auth_identities, workspace_memberships, sessions, roles, permissions, role_permissions, membership_roles, workspace_invitations, integration_connections, workspace_settings.
- Assets: assets.
- Models/conversations: model_providers, models, conversations, messages, conversation_participants, message_attachments, message_citations, message_feedback.
- Agents/execution: agents, agent_versions, tools, agent_tools, missions, mission_runs, execution_steps, step_dependencies, run_events, tool_calls, artifacts, artifact_links.
- Media/library: media_jobs, media_job_attempts, media_variations, media_job_inputs, asset_derivations, media_selections, asset_collections, collection_assets, tags, asset_tags, asset_exports.
- Metering: model_requests, model_usage.
- Safety/audit: safety_policies, policy_versions, action_requests, policy_checks, policy_bindings, approval_gates, approval_decisions, dispatches, dispatch_attempts, audit_events, audit_subjects.

Use existing table semantics and keys. Review the DDL to identify required columns, status enumerations, constraints and trigger behavior. Add new tables only when a real missing capability cannot be represented safely in the current schema. Write reversible, ordered migration scripts and a migration ledger. Do not run destructive changes or rewrite existing data. Include a database verification script that checks all expected tables and critical foreign keys after import.

Use repository/service modules, not raw SQL scattered across route handlers. Avoid N+1 queries. Paginate large collections. Add indexes only through reviewed migrations supported by query plans. Protect all reads and writes by workspace scope.

## 8. DESIGN — IMPECCABLE IS THE REQUIRED QUALITY BAR

Do not deliver a generic AI dashboard. The design must feel like a considered, precise, expressive creative instrument, with professional craft and a clear product identity.

Use the supplied `DESIGN.md` as the design-system source of truth and improve it when needed without losing its identity:

- Warm near-white canvas `#F5F6F9`, white surfaces, ink/navy text, vivid indigo, coral, soft mint and restrained lime accent.
- Manrope for UI, Newsreader/Georgia for editorial emphasis, DM Mono/Consolas for technical metadata.
- 4px spacing rhythm; coherent 8–10px control radii and approximately 17px main panel radius.
- Hierarchy should come from typography, whitespace, scale and contrast—not random decoration.
- Avoid black glassmorphism, generic purple/blue gradients, excessive blur, generic AI sparkle motifs, repetitive icon tiles and over-carded layouts.
- Use high-quality iconography from a coherent icon library, not emoji as core UI icons.
- Maintain visible focus, keyboard navigation, semantic landmarks, labels, accessible names, sufficient contrast and reduced-motion behavior.

### Mandatory Impeccable workflow

Use the Impeccable skill if available in the coding environment. Apply its relevant workflows to the real application, screen by screen:

1. `shape` — refine user journeys and interaction hierarchy before styling.
2. `critique` — identify generic, confusing, weak or inconsistent design choices.
3. `audit` — inspect visual and implementation quality, responsive behavior and accessibility.
4. `typeset` — refine type scale, line lengths, weights and hierarchy.
5. `layout` — refine grids, spacing, density, alignment and responsive composition.
6. `colorize` — use the brand palette with semantic color roles and contrast.
7. `distill` — remove noise, redundant labels, empty cards and decoration without task value.
8. `bolder` — give each major surface a distinctive, memorable visual signature without sacrificing usability.
9. `quieter` — reduce competing emphasis and unnecessary UI noise.
10. `animate` — implement meaningful, restrained interaction motion.
11. `delight` — add purposeful micro-interactions and useful finishing details.
12. `adapt` — make responsive and contextual behavior feel intentionally designed.
13. `harden` — handle loading, empty, error, offline, permission, quota, validation and edge states.
14. `onboard` — make first-run setup and empty states understandable.
15. `optimize` — improve rendering, loading, interaction latency and asset performance.
16. `polish` — perform final visual and interaction refinement.

Do not merely say these workflows were used. Record concrete findings and changes in `docs/DESIGN-REVIEW.md`.

### Required visual craftsmanship

- Design a strong app shell with a distinctive navigation system, useful workspace switcher, clear page title/context, compact utility actions and responsive mobile navigation.
- Create a deliberately composed Overview, Chat, Studio, Agents, Library, Sentinel, Models/Providers, Usage, Members, Audit and Settings screens. Each page needs its own information architecture and not just a repeated card grid with different headings.
- Chat should prioritize the conversation, readable message typography, code blocks, citations/attachments, streaming state, composer and history. Do not let the sidebar or decorations dominate.
- Studio should feel like a real creative tool: prompt area, model/capability selector, aspect/format settings only when supported, reference input, generation queue, outputs and history. Avoid a generic dashboard grid.
- Agents should communicate orchestration, steps, permissions and run state with a legible timeline/graph or trace—not fake metrics.
- Library should make finding and inspecting assets effortless.
- Sentinel should make risk, policy, requested action and approval consequences unmistakable.
- Include meaningful empty, loading/skeleton, disabled/not-configured, success, failure, retry, no-results and permission-denied states.
- Use restrained transitions (roughly 150–220ms for common UI transitions) and honor `prefers-reduced-motion`.
- Test visual layouts at narrow mobile (around 360–390px), tablet and desktop widths. Prevent horizontal overflow, clipped composer controls and inaccessible menus.

Do not reduce product scope or remove existing meaningful copy/functionality merely to make the UI visually simpler. Improve content structure and remove only redundant/no-value material.

## 9. SECURITY AND RELIABILITY CHECKLIST

Implement and verify:

- HttpOnly, Secure, appropriately SameSite cookies; session rotation/revocation; CSRF and origin protection.
- Strong password hashing and auth rate limiting.
- Workspace/resource authorization on every endpoint, not merely in the UI.
- SQL parameterization and least-privilege database user.
- Server-only secrets and log redaction.
- Upload size/type checks, signature validation, private buckets, signed URLs and ownership checks.
- SSRF protection for agent web/network tools; allowlisted destinations and blocked private/link-local metadata ranges.
- Rate limiting and abuse protection for chat, media generation, uploads, login and agent runs.
- Idempotency keys for job creation, approval decisions, retries and external side effects.
- Safe error messages, request IDs, structured logs and no stack traces/secrets to clients.
- Content Security Policy and secure headers; review CORS if any separate service remains.
- Protection against XSS, CSRF, IDOR, SQL injection, file upload attacks, path traversal, prompt injection and excessive agent permissions.
- Retention/deletion controls for files and conversations; explain data processing and third-party provider transmission.
- No destructive migration without backup and an explicit reviewed migration plan.

## 10. ENGINEERING QUALITY AND TESTING

Use strict TypeScript, clear module boundaries, typed DTOs, schema validation at all request boundaries, and consistent errors. Keep provider SDKs and SQL code server-only. Avoid giant monolithic components; split the workspace into accessible, composable feature modules while preserving the current design.

Add or update:

- Unit tests for env validation, auth helpers, permissions, SQL repositories, provider adapters, job state transitions, idempotency and Sentinel policy decisions.
- Integration tests for core database repositories and route handlers using an isolated test database or controlled test doubles.
- End-to-end tests for registration/login, create workspace, create conversation, streamed chat, upload asset, image job lifecycle, create agent/mission, approval decision, and logout.
- Accessibility checks for semantic structure, names, focus behavior, keyboard interactions and contrast.
- Visual regression screenshots for each principal surface at mobile/tablet/desktop widths.
- Failure tests: missing provider key, provider 429/500/timeout, database unavailable, expired session, unauthorized workspace ID, oversized/invalid file, cancelled job, duplicate queue delivery and approval replay.

Run the actual available commands and fix all failures:

- `npm install` using the lockfile/package manager appropriate to the repo.
- `npm run typecheck` (add the script if missing).
- `npm run lint`.
- unit/integration/E2E test suites.
- `npm run build`.
- `vercel build` if the Vercel CLI is available and credentials are not needed for local build.

Do not hide test failures or mark tests as passed when they were not run. If credentials are absent, run provider adapter tests against deterministic test doubles and label those tests as mocks; separately show the steps needed for live verification.

## 11. SEO, PERFORMANCE AND PRODUCT READINESS

Even though SHAP is an authenticated application, make public entry pages polished, fast and discoverable. Add correct metadata, title templates, descriptions, Open Graph/Twitter cards, favicon/app icon, canonical URL, robots rules, sitemap where appropriate and structured metadata only where valid. Keep private workspace routes out of indexing.

Optimize bundle size, dynamic-load heavy Studio/editor/graph modules, use correct image delivery, avoid layout shifts, keep server components where possible and prevent unnecessary client state duplication. Add appropriate loading boundaries and route-level error boundaries.

Include telemetry/analytics only through explicit configuration and with privacy-conscious defaults. Do not collect prompt content or secrets in analytics.

## 12. REQUIRED DELIVERABLES

The finished repository must contain:

1. A complete Vercel-deployable Next.js application with all product routes and polished responsive screens.
2. Real same-origin server API routes for every enabled feature.
3. Secure Neon PostgreSQL data-access layer mapped to the converted 57-table schema, plus incremental migrations for reviewed additions.
4. Provider adapters for the configured text/vision/image/audio services and capability-gated video/3D services.
5. Durable media/agent job processing using a verified Vercel-native workflow/queue option or a clearly documented minimal external worker.
6. Private object storage, upload/download flows and asset records.
7. Real auth, workspace isolation, RBAC, Sentinel approvals and audit events.
8. A provider readiness screen that never reveals keys and clear no-key states.
9. `.env.example` with placeholders only and complete env validation.
10. `docs/VERCEL-ENVIRONMENT-VARIABLES.md` — exact environment variable checklist and source links.
11. `docs/VERCEL-DEPLOYMENT.md` — exact GitHub import, root directory, build settings, deployment sequence, domain, environment scopes, redeploy and rollback instructions.
12. `docs/DATABASE-MIGRATION.md` — backup, BACPAC/export, compatibility checks, cloud import, firewall/networking and rollback.
13. `docs/PROVIDER-SETUP.md` — how to obtain each optional key, required API permissions, free/paid status verified at implementation time, tested models and feature coverage.
14. `docs/ARCHITECTURE.md` — real component topology, sequence diagrams and trust boundaries.
15. `docs/SECURITY-REVIEW.md` — threat model and mitigations.
16. `docs/DESIGN-REVIEW.md` — concrete Impeccable findings and applied improvements.
17. `docs/TEST-REPORT.md` — commands run, actual results, skipped tests and known limitations.
18. A clean README with local setup, Vercel deployment and troubleshooting.

## 13. EXECUTION ORDER

Work in this order and make progress in the repository:

**Phase 1 — inspect and decide**
- Inspect source files, schema DDL, existing screens and current build.
- Research current official Vercel, Neon PostgreSQL, storage and AI provider docs.
- Decide the Vercel-first architecture and clearly identify any service that cannot safely run on Vercel Hobby.
- Write a concise architecture decision record before implementation.

**Phase 2 — foundations**
- Fix project dependencies and scripts; create/review lockfile.
- Build central env validation, server-only modules, auth/session layer, Neon PostgreSQL connection/repositories, safe API error handling and same-origin API client.
- Create reviewed migrations only when required.

**Phase 3 — make the existing frontend production-quality**
- Refine design system and split the workspace component into feature components.
- Apply Impeccable review workflow to every surface.
- Make every enabled action call a real route and display actual persisted state.

**Phase 4 — real integrations**
- Connect auth/workspaces/chat/attachments.
- Connect provider registry and streaming models.
- Implement image generation/editing and media persistence.
- Implement audio capabilities.
- Implement durable agents/missions/tool calls and Sentinel approval gates.
- Implement Library, usage, notifications, roles and audit.

**Phase 5 — hardening**
- Run the security, failure, responsive, accessibility, visual and functional tests.
- Fix all reproducible defects.
- Confirm Vercel build and deployment configuration.
- Produce exact docs and test report.

## 14. ACCEPTANCE CRITERIA — DO NOT CALL IT FINAL UNTIL THESE PASS

- `npm run build` succeeds in a clean install environment.
- Vercel build configuration is valid and the application can be imported from the intended GitHub repository without root-directory confusion.
- No server secret is included in browser JavaScript, source maps, logs, repository history or client-visible API responses.
- No feature presents mock/sample output as real production data.
- No user or workspace data can be read or changed by another workspace member without permission.
- Real SQL reads/writes persist to the Neon PostgreSQL database; all schema compatibility exceptions are documented.
- Chat produces a real provider response and persists both sides of the conversation.
- Image generation produces a real provider output, stores it privately and records the resulting asset and job state.
- Audio workflows that are shown as enabled complete a genuine transcription or synthesis task.
- Video/3D capabilities that lack a configured real provider are visibly not configured rather than faked.
- An agent mission can be started, tracked after the browser closes, retried/cancelled safely, and its consequential actions are gated by Sentinel.
- File uploads are validated and private; downloads are authorized and time-limited.
- Provider missing-key, quota and outage states are understandable and safe.
- The design is visually coherent and high-quality across mobile, tablet and desktop, with accessible keyboard and screen-reader behavior.
- Deployment, environment setup, provider setup and database migration instructions are complete and reproducible.

## 15. FINAL RESPONSE FORMAT FROM THE CODING AGENT

At completion, report:

1. What was actually implemented (not intended).
2. Which routes/features are live and which require account keys or external infrastructure.
3. Exact Vercel environment-variable list grouped into required, optional and feature-specific.
4. Any secrets that must also be configured outside Vercel and the technical reason.
5. Database migration and networking status, including anything that still requires the user's laptop or Azure account.
6. Commands run and exact build/test outcomes.
7. Vercel deployment steps in order.
8. Remaining limitations, risks and any cost-sensitive decisions.

Do not claim “100% complete”, “production ready”, “deployed” or “fully working” unless the acceptance criteria have been evidenced. Prefer a precise, verifiable delivery over a confident but misleading claim.

---

## OFFICIAL DOCUMENTATION TO VERIFY AT IMPLEMENTATION TIME

Use current official documentation, not stale blog posts or remembered limits:

- Vercel environment variables: https://vercel.com/docs/environment-variables
- Vercel Functions: https://vercel.com/docs/functions
- Vercel Functions limits: https://vercel.com/docs/functions/limitations
- Vercel Queues: https://vercel.com/docs/queues
- Vercel Workflows: https://vercel.com/docs/workflows
- Vercel Blob: https://vercel.com/docs/vercel-blob
- Vercel Hobby plan: https://vercel.com/docs/plans/hobby
- Cloudflare Workers AI models: https://developers.cloudflare.com/workers-ai/models/
- Cloudflare Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/
- Private Vercel Blob: https://vercel.com/docs/vercel-blob/private-storage
- Azure SQL migration: https://learn.microsoft.com/azure/azure-sql/database/database-export
- Azure SQL firewall: https://learn.microsoft.com/azure/azure-sql/database/firewall-configure

**Start by inspecting the repository and producing the architecture decision record. Then continue through implementation. Do not stop at the plan.**
