# SHAP same-origin API contract

The browser calls same-origin `/api/v1/*` routes. SQL and provider credentials are read only in server-side Node.js modules. Do not set `NEXT_PUBLIC_SHAP_API_URL` and do not expose provider credentials to client bundles.

## Implemented routes

| Method | Route | Purpose | Requirements / boundaries |
|---|---|---|---|
| `GET` | `/health` | SQL connection and application health summary | SQL connection must be remotely reachable in production. Queue readiness requires Preview verification. |
| `GET` | `/api/v1/system/readiness` | Reports database reachability and configured provider/storage state | Presence checks are not live provider/queue checks. |
| `GET` | `/api/v1/integrations/connections` | Reports safe configured/missing environment-variable state | Never returns secret values. |
| `POST` | `/api/v1/auth/register` | Creates account, password identity, workspace, owner membership and session | Baseline schema + migration 001. |
| `POST` | `/api/v1/auth/login` | Verifies scrypt password and issues opaque session cookie | Baseline schema + migration 001. |
| `GET` | `/api/v1/auth/session` | Resolves session and workspace | Baseline schema + migration 001. |
| `POST` | `/api/v1/auth/logout` | Revokes session | Baseline schema + migration 001. |
| `POST` | `/api/v1/auth/password-reset/request` | Sends one-time reset email | `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL`. |
| `POST` | `/api/v1/auth/password-reset/confirm` | Consumes reset token and revokes sessions | Baseline schema + migration 001. |
| `GET/POST` | `/api/v1/conversations` | Lists/creates workspace conversations | Baseline schema. |
| `GET` | `/api/v1/conversations/:id/messages` | Loads conversation messages | Workspace ownership/visibility checks. |
| `PATCH/DELETE` | `/api/v1/conversations/:id` | Renames/archives conversation | Workspace ownership/visibility checks. |
| `GET` | `/api/v1/models` | Lists active model catalog entries | Configured model registration and migration 002/003. |
| `POST` | `/api/v1/chat/completions` | Streams actual chat response using `XAI_API_KEY`, persists user/assistant messages and model request/usage when reported | `XAI_API_KEY`; optional `XAI_MODEL` defaults to `openai/gpt-oss-120b`. Groq Responses API SSE streaming and function calling. |
| `GET/POST` | `/api/v1/assets` | Lists/uploads private assets and SQL metadata | Private Vercel Blob; route upload cap is 4 MB. On Vercel, connect a private Blob store; locally, set `BLOB_READ_WRITE_TOKEN`. |
| `GET` | `/api/v1/assets/:id/download` | Authorizes asset, reads the private Blob through the SDK and streams the object through the same-origin route | Private Vercel Blob + SQL. |
| `POST` | `/api/v1/media/jobs` | Image generation/edit through Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`); writes media job/attempt/variation and private asset | Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`) configuration, private Vercel Blob, migration 002; synchronous provider request, not a durable media worker. |
| `GET` | `/api/v1/media/jobs/:id` | Loads media job status/details | Workspace-scoped SQL read. |
| `POST` | `/api/v1/audio/transcriptions` | Batch audio transcription | Cloudflare Workers AI credentials + private Vercel Blob + migration 003; 4 MB route cap. |
| `POST` | `/api/v1/audio/speech` | English speech synthesis | Cloudflare Workers AI credentials + private Vercel Blob + migration 003. |
| `GET/PATCH` | `/api/v1/workspace` | Loads/updates workspace name, slug and approval setting | Workspace owner/admin; Neon PostgreSQL. |
| `PATCH` | `/api/v1/workspace/settings` | Updates approval requirement, retention and monthly budget | Workspace owner/admin; Neon PostgreSQL. |
| `GET/POST` | `/api/v1/workspaces` | Lists memberships and creates a new workspace | Authenticated user; Neon PostgreSQL. |
| `POST` | `/api/v1/workspaces/:id/switch` | Changes active workspace for the current session | Requires active membership. |
| `GET` | `/api/v1/workspace/members` | Lists current workspace members and roles | Workspace-scoped SQL read. |
| `PATCH` | `/api/v1/workspace/members/:id/role` | Updates member role (owner transfer prohibited) | Owner/admin; Neon PostgreSQL. |
| `DELETE` | `/api/v1/workspace/members/:id` | Revokes member access | Owner/admin; owner and self-removal are blocked. |
| `GET/POST` | `/api/v1/workspace/invitations` | Lists and creates seven-day invitations | Owner/admin; migration 006; optional Resend email. Without Resend, a one-time invitation link is returned for sharing. |
| `POST` | `/api/v1/workspace/invitations/accept` | Accepts an invitation for the signed-in matching email and switches active workspace | Migration 006; token hash validation. |
| `GET` | `/api/v1/usage/summary` | Aggregates persisted model request/usage and media job counts for 30 days | Recorded SQL usage only; provider costs may be absent if provider did not report them. |
| `GET` | `/api/v1/audit/events` | Lists workspace audit events and redacted details | Workspace-scoped SQL read. |
| `GET` | `/api/v1/notifications` | Lists user/workspace notifications | Migration 006. |
| `POST` | `/api/v1/notifications/:id/read` | Marks a notification as read | User/workspace-scoped update. |
| `GET` | `/api/v1/sentinel/approvals` | Lists pending approval actions for a different requester | Existing action_requests/approval_gates rows; owner/admin. |
| `POST` | `/api/v1/sentinel/approvals/:id/decision` | Records an approve/deny decision with payload hash and self-approval protection | Owner/admin; this records a decision but does not execute or dispatch external actions. |
| `GET/POST` | `/api/v1/agents` | Lists and creates versioned agents with selected tool grants | `XAI_API_KEY`, private Vercel Blob if document creation is selected, migration 004. |
| `PATCH/DELETE` | `/api/v1/agents/:id` | Publishes a new immutable agent version / archives agent | Workspace-scoped SQL + migration 004. |
| `GET/POST` | `/api/v1/missions` | Lists missions / creates a queued durable mission and publishes a Vercel Queue message | `XAI_API_KEY`, reachable SQL, migrations 004–006, provisioned Vercel Queue trigger. |
| `GET` | `/api/v1/missions/:id` | Loads mission, final result, run steps, events, tool calls and delegation-wait state | Workspace-scoped SQL + migrations 004–006. |
| `POST` | `/api/v1/missions/:id` | Cancels a mission and its same-workspace delegation tree | SQL + migrations 004–006. |
| `PATCH` | `/api/v1/missions/:id` | Pauses/resumes a mission; parent waiting on children resumes automatically | Vercel Queues + SQL + migrations 004–006. |
| `POST` (Vercel-triggered) | `/api/queues/agent-run` | Consumes agent run messages and invokes the bounded SQL-checkpointed agent runtime | Vercel push trigger in `vercel.json`; must test in Preview. |

## Agent tool registry

Migration 004 registers these built-in tools:

- `search_workspace_assets` — read-only search within the active workspace.
- `search_workspace_conversations` — searches completed messages within the active workspace.
- `create_workspace_document` — writes a private document asset and artifact.
- `search_web` — optional Tavily-backed web search.
- `generate_image` — configured Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`) and private storage.
- `delegate_agent` — creates a child run for another active agent in the same workspace, up to a depth of three.
- `get_delegated_results` — retrieves child mission states/results.

Only tools granted to an immutable agent version are offered to the model. The server validates tool names and arguments; model output does not execute arbitrary code or SQL.

## Not implemented as live functionality

- Sentinel policy authoring/evaluation and external dispatch. The current approval API records decisions on existing gates; it does not dispatch an external action.
- Video generation and 3D generation providers.
- General code execution or hosted sandbox.
- Full-duplex real-time voice conversation.
- Provider-billed cost coverage where a provider does not return usage/cost data; usage summary only aggregates recorded rows.
- Durable media generation workers with independent polling/cancellation (current image request is synchronous).

The UI must show honest unavailable/configuration states for these functions; never return a fake successful result.

## Error convention

API errors use stable `code` and `message` fields where implemented. Do not expose SQL text, stack traces, credentials, authorization headers or infrastructure secrets. Private API responses use `Cache-Control: no-store`.

## Cross-cutting rules

- Resolve the session on the server for protected routes.
- Scope every user-owned query and mutation to the active workspace.
- Bind SQL values as parameters.
- Validate request payloads, file types and provider responses.
- Treat queue messages as identifiers only; reload authoritative user/mission/agent/workspace data from SQL.
- Design queue consumers for at-least-once delivery.
- Treat `missions.status = 'draft'` as saved intent, not a running task. A live mission must have a `mission_runs` record and successful queue publication.
