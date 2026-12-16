# SHAP — Product Completion, Design and Deployment Specification

> This document is the retained product and engineering specification for SHAP. It describes intended capabilities and constraints; it is not a status report.

## Product goal

SHAP is a multimodal AI workspace for individuals and teams: a place to think, create, delegate, organize assets, and retain oversight of consequential agent actions.

The product direction includes:

- Authentication, workspaces, members, invitations, roles and permissions.
- Persistent AI chat, streaming, attachments and image understanding.
- Creative Studio for supported image and audio workflows.
- Agent definitions, tools, missions, delegation, execution traces and human approval gates.
- Asset library with private storage, metadata, search, collections and downloads.
- Provider configuration, capability discovery, usage controls and notifications.

A surface is not complete just because it looks finished. Each primary action should do its advertised job, persist the appropriate state, handle failure, and provide a visible result.

## Architecture principles

- Keep the Next.js App Router as the deployed application and implement same-origin API endpoints using server-side Route Handlers.
- Keep database access, provider clients, authentication/session handling, object storage and secret access in server-only modules.
- Use Neon PostgreSQL for application persistence.
- Use durable queue-backed execution for long-running agent work; persist state before enqueueing and make consumers idempotent.
- Keep client components free of database drivers, provider SDKs, secret values and privileged modules.
- Do not add an external backend service unless it has a justified, documented role.

## Security and reliability principles

- Never commit real provider keys, database credentials, session secrets or private environment files.
- Scope conversations, assets, missions and workspace operations to the authenticated workspace.
- Validate agent tools using server-side registries and explicit permissions.
- Treat queue delivery as potentially repeated; rely on persisted state, leases, checkpoints and idempotency.
- Keep consequential external actions behind explicit authorization and approval controls.
- Distinguish provider configuration from actual provider health.

## Design principles

Use DESIGN.md as the source of truth for visual tokens, typography, spacing, component behavior and motion. Preserve the existing product identity and improve the application as a cohesive workspace rather than replacing it with a disconnected redesign.

## Deployment principles

The application is structured for Vercel with Neon PostgreSQL, provider integrations, private Vercel Blob storage and Vercel Queues. Preserve the vercel-build lifecycle so database migrations run before the Next.js build. Configure secrets in the deployment environment, never in source control.

## Scope boundaries

Do not claim video/3D generation, arbitrary code execution, full-duplex real-time voice, or complete Sentinel policy orchestration as shipped unless those capabilities are implemented, enabled, and demonstrated in the current release.
