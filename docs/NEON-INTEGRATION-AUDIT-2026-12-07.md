# SHAP Neon integration audit — 2026-12-07

## Scope
Audited the supplied `SHAP-NEON-POSTGRESQL-SQL-TRANSLATION-FIX.zip`. No live Neon credentials, Vercel credentials, Groq credentials, Cloudflare credentials, Blob credentials, or Queue credentials were available. No production database or deployment was modified.

## Changes included in this audit package
- Corrected the SQL compatibility test to accept PostgreSQL's valid `AS alias` syntax emitted by the current `OUTER APPLY` translator.
- Added a regression test for the exact class of query that caused the production `42601` error: a boolean predicate followed by an ordinary `LEFT JOIN` must remain unchanged.
- Added a `CROSS APPLY` → `CROSS JOIN LATERAL` contract test.

## Tests executed
- `npm test`: PASS. Migration contract tests, SQL compatibility tests, and provider contract tests all pass.
- TypeScript/TSX syntax scan in provider contract tests: PASS (65 files).
- `tsc --noEmit`: NOT VERIFIED. The checkout has no `node_modules`; compiler reports missing Next.js, React, pg, Vercel Queue, Sharp, and Node type dependencies. This is an environment/dependency absence, not evidence of source type correctness or incorrectness.
- `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`: timed out in this environment. No lockfile was generated. Do not treat dependency lockfile as fixed.

## Static connectivity observations
- 39 API route handlers were found.
- 37 route handlers contain catch blocks; only 3 currently call `logDatabaseError` (the diagnostic patch's session, models, and conversations routes).
- 34 route handlers with catch blocks do not use the shared database diagnostic logger. They should be instrumented selectively at database boundaries; do not indiscriminately log every caught error because many catches also handle provider, queue, storage, validation, and cleanup failures.
- The application SQL contains SQL Server idioms translated by `lib/server/db.ts`, including `TOP`, `SYSUTCDATETIME`, `DATEADD`, `ISNULL`, `COUNT_BIG`, `NEWID`, `OUTPUT INSERTED`, `@@ROWCOUNT`, `OUTER APPLY`, and `CROSS APPLY`. Existing compatibility tests cover representative cases, not every query in every route.
- Static table-reference scan previously found 41 distinct application table references and 61 tables declared by migrations. This does not validate column names, constraints, triggers, runtime permissions, or data state.
- Nine migration files are present after the Groq provider catalog follow-up. Migration contract test passes, but this does not prove the exact live Neon database has the expected migration checksums or seed rows.

## Risks / required live verification
1. Run a read-only migration/schema verification against the exact Neon database used by the deployed Vercel environment.
2. Run translated application queries against PostgreSQL, especially auth/session, model catalog, conversation list/create, chat history/persistence, workspace membership/role queries, agent listing, mission execution, and media jobs.
3. Verify transaction rollback and multi-statement behavior on a real PostgreSQL connection. The adapter deliberately pins multi-statement requests to one client; live tests should verify every transaction path releases its client.
4. Verify Groq, Cloudflare, Vercel Queue, Vercel Blob and storage contracts with preview credentials. Current provider tests are mocked contract tests only.
5. Review partial-failure semantics: conversation/message persistence around provider failures, queue enqueue failure after DB writes, and session issuance after registration transaction commit.
6. Add a package lockfile in a network-enabled environment and deploy with `npm ci`-reproducible dependency resolution.
7. Add selective safe diagnostics to remaining database-backed routes. Do not log parameter values, SQL bind values, cookies, authorization headers, API keys, passwords, or full connection strings.

## Deployment guidance
This package contains no new database migrations and no destructive data operations. It is safe to use as the source baseline for the next Preview deployment, but it is not a certification that all integrations are production-ready. Test the repaired session/models/conversations path first, then execute the workflow checklist above before promoting to production.


## Follow-up: chat message persistence diagnostics

The live Vercel logs supplied after the audit showed requests reaching `/api/v1/chat/completions` but did not include the PostgreSQL error behind `MESSAGE_PERSIST_FAILED`. Inspection found that the transaction catch block discarded the original exception, preventing identification of a missing table/column, constraint violation, SQL translation issue, or transaction error.

The chat route now calls the shared `logDatabaseError` helper for the message-persistence exception and separately logs rollback failures. The logger records PostgreSQL code, severity, schema, table, column, constraint, and a sanitized/truncated message; it does not return database details to the browser. This is diagnostic instrumentation, not a claim that the underlying live database defect is already fixed. After deploying this build to Preview and sending one test message, inspect the `[SHAP database] Request failed` entry for operation `POST /api/v1/chat/completions message persistence`.

The deterministic `npm test` suite passed after this change. Live Neon behavior remains unverified until the new log is captured.


## Follow-up: PostgreSQL 42P18 chat persistence fix

The deployed log identified PostgreSQL error `42P18` (`could not determine data type of parameter $5`) in the chat message-persistence transaction. The affected value is the configured model key passed as the first value argument to `json_build_object`. That function accepts a polymorphic value and the surrounding SQL did not give PostgreSQL enough context to infer the parameter type. Both new-message and regeneration branches now pass `CAST(@modelKey AS text)` into `json_build_object`, so the translated bind parameter is explicitly typed.

The database adapter's generic row contract now constrains `ShapRequest.query<T>` and `QueryRows<T>` to `pg`'s `QueryResultRow`, avoiding the reported unconstrained-generic TypeScript error. A regression test checks both persistence branches, verifies that the generated PostgreSQL query contains `CAST($5 AS text)`, verifies bind ordering, and checks the row-generic constraint. This is source-level/translation verification; it does not replace a live Neon query or a production build with installed dependencies.
