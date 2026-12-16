# SHAP Security Review — Source Review, Not Certification

## Implemented controls

- Provider and database secrets are read by server-only modules; readiness endpoints do not return secret values.
- No provider credentials use `NEXT_PUBLIC_*` variables.
- Password hashing uses Node.js scrypt with timing-safe comparison.
- Opaque session tokens are stored as hashes in Neon PostgreSQL and issued in HTTP-only cookies; logout/reset revokes sessions.
- SQL values are parameter-bound through the database request adapter.
- Conversations, assets, agent definitions and mission data are scoped to the active workspace.
- Private Vercel Blob objects are retrieved only through a same-origin route that authenticates the session and enforces workspace ownership.
- Upload routes enforce a size cap, MIME checks and file-signature checks.
- Chat image attachments are resolved from workspace-owned private assets.
- Agent tools are registered server-side, selected per immutable agent version and validated before execution.
- Agent tool handlers use workspace IDs loaded from authoritative PostgreSQL mission records; model output cannot execute raw code or SQL.
- Agent queue messages contain identifiers only; the consumer reloads mission and workspace state from PostgreSQL.
- PostgreSQL row locks, leases, deterministic IDs, checkpoints and queue idempotency keys reduce duplicate work under Vercel Queues' at-least-once delivery model.
- Delegation is restricted to active agents in the same workspace and maximum depth three.
- Agent execution has bounded turn/tool/time budgets; uncertain image side effects are blocked rather than blindly replayed.
- Workspace APIs support switching, creating, listing, inviting, accepting invitations, changing roles and removing members; the workspace owner cannot be demoted or removed through these endpoints.
- Sentinel endpoints list existing pending approval gates and record owner/admin approve/deny decisions with payload-hash and self-approval checks; this does not implement the complete policy-evaluation or dispatch control plane.
- Selected consequential operations write hash-chained audit records; audit capture is not yet comprehensive.
- Next.js baseline security headers are configured.

## Required before public production use

- Complete endpoint rate limiting, brute-force protections and CSRF tests.
- Review same-site cookie, proxy trust and canonical-origin behavior on the actual Vercel domain.
- Consider separate Neon roles/credentials for build-time migrations and runtime queries; the migration role necessarily needs DDL privileges, while the runtime role should not.
- Confirm Vercel Queue trigger security and project provisioning through a real Preview deployment.
- Add automated tests for cross-workspace access, session abuse, mission-control races and queue redelivery.
- Add per-user/provider quotas and hard spending limits for model and image-generation calls.
- Complete Sentinel policy authoring/evaluation, approval-gate creation and transactional revalidation before enabling consequential external agent tools.
- Add malware scanning/quarantine for uploaded documents before allowing automated ingestion in sensitive workspaces.
- Test cancellation during external tool execution and define recovery behavior for operations that may complete after cancellation.
- Complete a dependency audit, install from a committed lockfile and run a third-party security review before handling sensitive production data.

## Known boundaries

This is a source review, not a penetration-test certification. No live Neon database, real provider, Vercel Queue or deployed browser session was available during this build. Sentinel's full policy authoring/evaluation and external dispatch control plane is not implemented. Workspace administration endpoints require live authorization tests. Private Vercel Blob must be connected and verified with a real upload/download test. The migration runner executes during the Vercel build and therefore needs DDL privileges; separate runtime credentials are recommended. The custom Qwen engine is not executed inside the Node.js application.
