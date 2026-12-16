# SHAP — A Multimodal AI Experience

SHAP is a multimodal AI workspace that brings conversational AI, creative media tools, persistent workspaces, and configurable agent workflows into one application.

![SHAP system overview](docs/shap-architecture.svg)

*This diagram summarizes the documented application structure; it is not a live runtime trace.*

## Product capabilities

- Persistent conversations and streaming AI responses.
- Image generation and reference-image editing.
- Audio transcription and speech synthesis.
- Workspace-scoped assets and private media storage.
- Configurable agents with versioned definitions and tool permissions.
- Multi-step agent missions with execution events, checkpoints, pause/resume/cancel, and child-agent delegation.
- Human-visible execution traces and approval-oriented workflows.

## Architecture

| Layer | Technology / responsibility |
|---|---|
| Web application | Next.js 16, React 19, TypeScript |
| API | Same-origin Next.js route handlers |
| Database | Neon PostgreSQL through the pg driver |
| Text and agent reasoning | Groq Responses API |
| Image and supported audio tasks | Cloudflare Workers AI |
| Private media | Vercel Blob |
| Long-running agent work | Vercel Queues with PostgreSQL-backed state |
| Authentication | Scrypt password hashing and opaque, HTTP-only sessions |

Provider credentials and database access are handled in server-only modules. The agent runtime reloads authoritative mission state from PostgreSQL and validates tools against server-side registries.

## Repository map

- `app/` — Next.js application routes and UI.
- `lib/server/` — providers, persistence, authentication, assets, and agent runtime.
- `database/postgres/migrations/` — ordered PostgreSQL schema migrations.
- `scripts/` — migration and contract-test scripts.
- `backend/reference/` — retained Python research/reference material; it is not loaded into the Vercel Node.js runtime.
- `DESIGN.md` — visual system and interface guidance.
- `docs/` — API contracts, architecture, agent runtime, and deployment notes.

## Local development

Requirements: Node.js 22+ and a configured PostgreSQL database.

```bash
npm install
cp .env.example .env.local
npm run db:migrate
npm run dev
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Set the required values in `.env.local` using your own provider accounts. Never commit real credentials.

## Validation

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

## Deployment

The application is structured for a Vercel deployment with Neon PostgreSQL, configured AI providers, private Vercel Blob storage, and Vercel Queues. Use the deployment documentation in this repository when configuring the connected project.

## Scope

Describe only features that are implemented and enabled in the current release. Do not present video/3D generation, arbitrary code execution, full-duplex real-time voice, or complete Sentinel policy orchestration as shipped features unless they are available in the deployed application.

## License

Add the license that applies to this project before redistributing it.
