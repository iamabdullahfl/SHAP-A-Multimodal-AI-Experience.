# SHAP Agent Runtime — Vercel-native design

## Runtime shape

Agent mission APIs and the queue consumer are part of the same Next.js project:

- `POST /api/v1/missions` creates a mission/run/checkpoint in Neon PostgreSQL and publishes `shap-agent-runs` to Vercel Queues.
- `app/api/queues/agent-run/route.ts` is a Vercel push consumer configured by `vercel.json`.
- `lib/server/agents/engine.ts` implements the bounded Groq Responses API tool-calling loop.
- `GET /api/v1/missions/[id]` returns run status, steps, run events, tool calls and result.
- `PATCH /api/v1/missions/[id]` supports pause/resume; `POST` cancels.
- `database/postgres/migrations/0006_agent_runtime.sql` adds run checkpoint and delegation tables and built-in tools.
- `database/postgres/migrations/0007_agent_delegation_waits.sql` adds parent waiting state for child-agent coordination.

No independent FastAPI server, worker host or Redis service is required for this agent path. Chat reasoning uses `XAI_API_KEY` / Groq Responses API; image creation tools use Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`).

## State model

Mission records use the existing schema states (`draft`, `active`, `completed`, `cancelled`). Mission runs use (`queued`, `running`, `paused`, `succeeded`, `failed`, `aborted`). Execution steps use (`queued`, `running`, `succeeded`, `failed`, `aborted`). Tool calls use (`pending`, `running`, `succeeded`, `failed`, `blocked`). The UI distinguishes a manual pause from a parent run waiting for child agents with `agent_run_state.awaiting_delegations`.

The run checkpoint stores the serializable model transcript and reasoning iteration. The queue message contains only identifiers and is not trusted as an authorization grant; the consumer re-loads workspace/mission/agent state from Neon PostgreSQL.

## Agent loop

1. The consumer validates the message shape and loads mission, agent version, model and workspace scope.
2. A SQL lease (`lease_token`, `lease_expires_at`) prevents two deliveries from executing the same run concurrently.
3. The runtime loads the checkpoint and obtains tools granted to the immutable agent version.
4. It calls the Groq Responses API with JSON-schema function tools.
5. Tool arguments are parsed, bounded and validated. Only registered tools can run.
6. Each reasoning call and tool action is recorded in `model_requests`, `model_usage`, `execution_steps`, `tool_calls` and `run_events`.
7. The transcript is checkpointed after model responses and tool results.
8. A final assistant response terminates the run. Time-budget or retryable provider failures release the lease and cause queue retry; the next delivery resumes from SQL.

Current reasoning limits: up to 8 turns, up to 16 total recorded tool calls, and about 225 seconds per consumer invocation. The agent configuration may set lower turn/tool limits. The queue consumer is configured for a 300-second max function duration and 600-second message visibility timeout.

## Built-in tools

| Tool | Operation | Permission / configuration |
|---|---|---|
| `search_workspace_assets` | Searches ready assets within current workspace | Read-only |
| `search_workspace_conversations` | Searches completed messages/conversations in current workspace | Read-only |
| `create_workspace_document` | Creates a markdown/text/code asset and artifact | Agent's write grant; deterministic asset ID |
| `search_web` | Uses Tavily web search | Requires `TAVILY_API_KEY` |
| `generate_image` | Calls the configured image provider and saves an asset/artifact | Requires Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`) plus private Vercel Blob storage; non-idempotent external cost |
| `delegate_agent` | Creates a child mission for another active agent in the same workspace | Agent's write grant; maximum delegation depth 3 |
| `get_delegated_results` | Reads child mission status/result | Read-only |

The schema migration seeds these tool definitions. Agent versions persist the tools and write grants selected when that version is published. Updating an agent creates a new version; existing missions remain attached to the version they started with.

## Multi-agent coordination

A delegated mission creates a child mission/run and a row in `agent_run_delegations`. The parent checkpoints the tool call and waits when child runs are still queued, running or paused. The parent is represented as paused with `awaiting_delegations=1`, and its lease is released. When the last child run reaches a terminal state, the child consumer checks the parent checkpoint, clears the wait state, records a run event and publishes the parent run again using an idempotency key. The parent's saved transcript then continues with `get_delegated_results` available.

If Vercel cannot accept the parent wake message, the parent is left paused and resumable from the UI. A child paused manually remains pending until it is resumed or cancelled.

Delegation depth is capped at three. Only agents in the same workspace are eligible. Child outputs are returned as data and are never treated as trusted instructions.

## Retry and side-effect model

Vercel Queues delivers at least once. It can redeliver after a timeout, deployment event or consumer failure. The runtime therefore uses:

- Stable run, reasoning-step, tool-call and artifact IDs.
- Vercel message idempotency keys.
- SQL leases and terminal-state checks.
- SQL checkpoints after each model/tool boundary.
- Deterministic asset IDs for document creation.
- Deterministic child mission/run IDs for delegation.
- A conservative block for uncertain image-generation calls after interruption to avoid unintentional duplicate charges.

This does not mean every external provider operation is exactly once. If an image API completes but the function is terminated before saving its response, SHAP cannot infer whether the provider charged or completed the request unless that provider offers its own idempotency/status API. Such uncertain actions are surfaced for review rather than blindly reissued.

## Pause, resume and cancel

- Pause changes run status to `paused`. The active invocation checks the state between model/tool boundaries and releases its lease at a safe checkpoint. An in-flight provider request is not forcibly stopped unless the provider call itself supports abort.
- Resume requires a cleared lease and a paused run. It creates a sequenced event and publishes a fresh queue message. A parent waiting for child agents cannot be manually resumed until the children finish, unless the wait state was cleared after a queue-send failure.
- Cancel marks the run aborted, mission cancelled, checkpoints complete, outstanding steps aborted and tool calls blocked. In-flight network requests may still finish; the runtime checks cancellation before subsequent operations.

## Security boundaries

- Model-generated content cannot call `eval`, `Function`, shell or arbitrary SQL.
- Tool names are selected from a server-side registry.
- Tool arguments are validated and unknown keys rejected.
- Workspace filters are applied inside each SQL tool.
- Delegation is same-workspace only.
- Web results and workspace documents are untrusted data, not policy instructions.
- Provider secrets remain server-side.
- Image provider-returned URLs must be HTTPS and host-allowlisted through Cloudflare image byte/base64 response validation; base64 output is preferred.

## Vercel constraints and honest limitations

This version uses Vercel Queues directly as the lower-level durable queue primitive; it does not bundle the higher-level Workflow SDK. Vercel documents Queues as at-least-once delivery with durable accepted messages, retries/redelivery and idempotency keys. The consumer is a Vercel Function, not a permanently running worker. Each delivery is bounded to less than the configured function duration and progress is saved between boundaries. Long tasks resume through queue deliveries; no unlimited single execution is promised.

A Vercel push consumer and the queue trigger must be active on the deployed project. A source-level `vercel.json` is not proof that a real mission can be published/consumed. Verify the queue in a connected Vercel Preview deployment. Vercel Queue feature availability, beta status, usage/plan limits and regional configuration can change; confirm current project availability and pricing before public production use.

The runtime requires migrations 004 and 005; migration 006 is also required for workspace notifications created at mission completion. It also requires a reachable Neon PostgreSQL database, a tool-calling-capable `XAI_API_KEY` / Groq Responses API, and the applicable optional provider/storage credentials. A laptop-local Neon PostgreSQL instance is not reachable from Vercel.
