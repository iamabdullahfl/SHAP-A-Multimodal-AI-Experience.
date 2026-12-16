# SHAP schema map — Neon PostgreSQL runtime

The historical source is `database/NLP project schema.sql`, a SQL Server DDL/seed script. It is not executed by the deployed app. Its 57 baseline tables, 123 foreign-key declarations, 22 explicit indexes, 90 check constraints and seed catalog have been converted into `database/postgres/migrations/0001_baseline.sql`. Runtime database access uses Neon PostgreSQL through `pg`.

## Identity and workspace (B02)
`users`, `workspaces`, `auth_identities`, `workspace_memberships`, `sessions`, `roles`, `permissions`, `role_permissions`, `membership_roles`, `workspace_invitations`, `integration_connections`, `workspace_settings`.

## Model catalog and conversations (B03)
`model_providers`, `models`, `conversations`, `messages`, `conversation_participants`, `message_attachments`, `message_citations`, `message_feedback`, `model_requests`, `model_usage`.

## Agents and execution (B04)
`agents`, `agent_versions`, `tools`, `agent_tools`, `missions`, `mission_runs`, `execution_steps`, `step_dependencies`, `run_events`, `tool_calls`, `artifacts`, `artifact_links`.

## Assets and media (B05)
`assets`, `media_jobs`, `media_job_attempts`, `media_variations`, `media_job_inputs`, `asset_derivations`, `media_selections`, `asset_collections`, `collection_assets`, `tags`, `asset_tags`, `asset_exports`.

## Safety, approvals, dispatch and audit (B06)
`safety_policies`, `policy_versions`, `action_requests`, `policy_checks`, `policy_bindings`, `approval_gates`, `approval_decisions`, `dispatches`, `dispatch_attempts`, `audit_events`, `audit_subjects`.

## Feature mapping

- Chat: conversations, messages, attachments, citations, feedback, model catalog, model requests and usage.
- Image/audio Studio: model catalog, media jobs/attempts/variations, assets and model requests/usage.
- Agents: agent definitions/versions, tool grants, missions/runs, steps, dependencies, events, tool calls, artifacts and delegation extension table.
- Library: assets, collections, tags and exports.
- Sentinel: approval-gate listing and decision recording use approval gates/decisions and audit events; policy authoring/evaluation and external dispatch remain incomplete.
- Auth/workspace: users, identities, sessions, workspaces, memberships, roles, permissions, invitations, integrations, workspace settings and `user_notifications`.

## Ordered PostgreSQL migrations

1. `0001_baseline.sql` — 57 baseline tables, constraints, indexes and initial role/model/tool catalog.
2. `0002_integrity.sql` — ten PostgreSQL integrity triggers corresponding to the ten source triggers.
3. `0003_auth_credentials.sql` — password hashes and one-time reset-token hashes.
4. `0004_provider_catalog.sql` — provider catalog cleanup and Cloudflare provider registration.
5. `0005_audio_models.sql` — optional Cloudflare audio model catalog entries.
6. `0006_agent_runtime.sql` — durable agent run state, delegation table and runtime tool seeds.
7. `0007_agent_delegation_waits.sql` — parent-agent wait state.
8. `0008_workspace_operations.sql` — invitation role and in-app notification table.

The build-time migration runner applies these files automatically, records SHA-256 checksums and verifies the baseline and integrity trigger counts. Do not edit applied migrations; add a new numbered migration.
