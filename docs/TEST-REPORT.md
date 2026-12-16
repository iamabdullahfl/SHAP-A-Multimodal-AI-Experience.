# SHAP test report — Neon PostgreSQL conversion

## Test environment

- Node.js `v22.16.0` and npm `10.9.2` are available.
- A clean dependency installation was attempted with `npm install --no-audit --no-fund`, but it timed out while accessing the package registry. Dependencies are therefore not installed in this workspace, and no package lockfile was generated. `npm run typecheck` was also attempted but is blocked by missing dependency/type packages; it is not a passing typecheck.
- No connected Neon credentials, Vercel project, private Blob store, Groq key, Cloudflare token or live queue trigger were available for end-to-end verification.

## Checks actually run

| Check | Result |
|---|---|
| PostgreSQL migration contract test | Passed: 57 baseline tables, 4 additive tables, 10 integrity triggers, 9 ordered migrations, including Groq provider catalog switch, migration runner checks, Vercel build hook and Neon environment variables |
| PostgreSQL query-compatibility tests | Passed: TOP/LIMIT conversion, nested OUTER APPLY/LATERAL, ordinary join preservation, named parameter binding, date/null helpers, UPDATE RETURNING, row-count splitting, the chat `42P18` model-key cast regression, and the `pg.QueryResultRow` generic constraint |
| Groq Responses API request/response parsing | Passed with deterministic fetch mocks |
| Groq SSE stream normalization | Passed with deterministic fetch mocks |
| Cloudflare FLUX.2 Klein generation/edit multipart contract | Passed with deterministic fetch mocks |
| TypeScript/TSX syntax transpilation | Passed: 65 source files, zero syntax diagnostics |
| Queue wiring and source guards | Passed by provider contract suite |
| JSON/config parsing and provider-secret source guard | Passed by provider contract suite |

These are deterministic source/contract checks. They do not execute the PostgreSQL migrations against a live Neon server.

## Database conversion source audit

| Item | Result |
|---|---|
| Baseline tables | 57 PostgreSQL table definitions found |
| Baseline column names | Compared against source DDL: all 57 table names and parsed column-name sets match |
| Explicit indexes | 22 in source and 22 in converted baseline |
| Primary keys | 57 in source and 57 in converted baseline |
| Foreign keys | 123 in source and 123 in converted baseline |
| Unique declarations | 56 in source and 56 in converted baseline |
| Check constraints | 90 in source and 90 in converted baseline |
| Integrity triggers | 10 PostgreSQL triggers in migration 0002 |
| Runtime table total | 61 tables after four additive tables are applied |
| Additive migrations | 9 ordered PostgreSQL migrations, including auth credentials, provider/audio catalog, agent runtime/delegation, workspace notifications and the Groq provider catalog |
| First-deploy migration runner | Present; direct connection preference, advisory lock, per-file transaction, SHA-256 checksum ledger and schema verification |

The structural comparison is a source-level comparison. It does not prove every constraint/trigger is semantically equivalent under every concurrent workload. The application retains a parameterized compatibility layer for many legacy query call sites, while mission controls and several lock-sensitive operations were rewritten using PostgreSQL transactions/row locks. All remaining SQL call paths still need live workflow testing.

## Not verified

| Check | Result |
|---|---|
| Clean `npm install` and lockfile generation | Not verified — registry installation timed out |
| Full `npm run typecheck` | Attempted but blocked by missing dependencies/type packages; not passed |
| `npm run lint` | Not verified — dependencies unavailable |
| `next build` | Not verified — dependencies unavailable |
| Applying all migrations to a disposable Neon database | Not run — no database credentials available in this environment |
| Vercel first-deployment migration execution | Not run — no connected Vercel project |
| Registration/login/session reset against Neon | Not run |
| Groq and Cloudflare live requests | Not run |
| Private Blob upload/download and workspace denial | Not run |
| Vercel Queue publish/consume/retry/delegation | Not run |
| Browser-based responsive/accessibility QA | Not run |
| Independent penetration test | Not run |

## Release gates

Do not describe the application as production-verified until:

1. A clean install succeeds and a lockfile is committed.
2. Full TypeScript, lint and Next.js production build checks pass.
3. A disposable Neon branch applies all nine migrations and passes the migration runner's schema verification.
4. A Vercel Preview build proves that `vercel-build` runs migrations before `next build`.
5. Registration/login, chat, media, assets, workspace operations, mission lifecycle, delegation and approvals pass authenticated integration tests against Neon.
6. Groq, Cloudflare, private Blob and Vercel Queues are tested with real credentials/services.
7. Cross-workspace authorization, concurrency races, queue redelivery and cancellation are tested.
8. Remaining incomplete product capabilities are disabled or clearly labelled.

This report intentionally distinguishes source conversion, deterministic mocked tests and live deployment verification.


## Chat persistence follow-up (2026-12-07)

The `42P18` production failure was traced to the model key bind parameter used inside `json_build_object` in both chat persistence branches. The parameter is now explicitly cast to `text` before it is passed to that polymorphic function. The query-compatibility suite asserts that the two branches retain this cast and that the generated fifth bind parameter becomes `CAST($5 AS text)` with the intended bind ordering. The `ShapRequest.query<T>` generic and its result wrapper are constrained to `pg.QueryResultRow`, addressing the reported TypeScript generic constraint error.

The updated `npm test` suite passes. A dependency install was retried but again timed out at the package registry; therefore full `tsc --noEmit`, lint and Next.js production build remain unverified. No live Neon database was available for execution of the repaired INSERT.


## Groq provider compatibility follow-up (2026-12-07)

The existing `XAI_API_KEY` and `XAI_MODEL` environment-variable names are intentionally unchanged. The runtime now treats the value in `XAI_API_KEY` as a Groq API credential, targets `https://api.groq.com/openai/v1/responses`, and defaults to `openai/gpt-oss-120b`. If the old `XAI_MODEL=grok-4.7` setting remains in Vercel, the runtime maps it to the Groq default instead of submitting an xAI model ID.

The Groq request omits the unsupported `include` field and does not send `store`; the complete transcript is supplied on each request. Groq 400 error details are retained in the application error for diagnosis. A new additive migration `0009_groq_provider.sql` disables the historical xAI catalog entry and seeds the active Groq provider/model without modifying any previously applied migration.

The updated `npm test` suite passes, including checks for the unchanged environment variable names, Groq endpoint/model, unsupported-field omission, SSE normalization and 400 error-detail propagation. `tsc --noEmit` was attempted but cannot complete in this workspace because dependencies are not installed (missing Next.js, Node types, pg and Vercel packages); the TypeScript/TSX syntax transpilation scan passes. No live Groq call or Neon migration was executed.


## Final scope pass (2026-12-07)

The final source pass intentionally keeps video and 3D out of the active Creative Studio modes. The active studio exposes image and audio only. The Models capability panel now reports configured-vs-missing provider configuration for Groq text/vision and Cloudflare image/audio, and labels configured providers as requiring a live test rather than claiming the endpoint is healthy.

The audio workspace now provides an explicit “Analyze transcript in Chat” action. It carries the transcript into a chat prompt requesting summary, key topics, decisions, action items, notable quotes and uncertainty handling. This is transcript-based LLM analysis, not native audio Q&A or acoustic speaker identification. Nova-3 transcription currently returns transcript text; advanced diarization/topic/sentiment options are not exposed in the UI.

The following remain intentionally incomplete and are not represented as complete: Sentinel policy authoring/evaluation and external dispatch; enforceable workspace budgets and cost accounting; usage time-series analytics; comprehensive audit ingestion; endpoint rate limiting/brute-force/CSRF hardening; malware scanning/quarantine; true real-time voice conversation; long-running queued image generation; live Neon migration execution; live provider, Blob, Queue and browser E2E tests. Video and 3D are excluded by product scope.

`npm test` passed after this pass. A dependency installation was attempted again and timed out at the package registry, so there is still no generated lockfile and full TypeScript, lint and Next.js production build checks remain unverified. No production credentials or deployed services were accessed.
