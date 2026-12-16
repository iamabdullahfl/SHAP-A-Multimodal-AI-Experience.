# SHAP — Neon PostgreSQL migration

## Decision

SHAP uses Neon PostgreSQL as its only application database. The original SQL Server schema is retained only as a historical source file. There is no requirement to preserve data from the local SQL Server database.

## Automatic first-deployment setup

The Vercel `vercel-build` script runs:

```bash
npm run db:migrate && next build
```

The migration runner:

1. Connects using `DATABASE_URL_UNPOOLED` (falls back to `DATABASE_URL` or `POSTGRES_URL`).
2. Acquires a PostgreSQL advisory lock so concurrent deployments cannot race migrations.
3. Creates `public.shap_schema_migrations` if it does not exist.
4. Applies sorted migration files in `database/postgres/migrations/` in individual transactions.
5. Stores a SHA-256 checksum for each applied migration and refuses to run if an already-applied migration has been edited.
6. Verifies the expected SHAP schema objects before allowing the build to continue.

No manual SQL execution or table creation in the Neon dashboard is required. If a migration fails, the Vercel build fails rather than publishing an application with a partial schema.

## Migration inventory

| Migration | Purpose |
|---|---|
| `0001_baseline.sql` | 57-table SHAP baseline, indexes, constraints, and initial role/model/tool catalog data |
| `0002_integrity.sql` | PostgreSQL equivalents of the ten integrity triggers |
| `0003_auth_credentials.sql` | Password credential and password-reset storage |
| `0004_provider_catalog.sql` | Provider catalog adjustments |
| `0005_audio_models.sql` | Cloudflare audio model catalog entries |
| `0006_agent_runtime.sql` | Durable agent runtime state and delegation tables, plus tool catalog entries |
| `0007_agent_delegation_waits.sql` | Parent-run delegation wait state |
| `0008_workspace_operations.sql` | Workspace invitation role and in-app notifications |

The source SQL Server schema is `database/NLP project schema.sql`. It is not executed by the application and is not a database backup.

## Environment variables

- `DATABASE_URL`: pooled Neon connection string used by serverless application functions.
- `DATABASE_URL_UNPOOLED`: direct Neon connection string used by migrations. This is preferred because the migration runner uses a session-level advisory lock and DDL.

Keep both values server-side. Never prefix them with `NEXT_PUBLIC_`, commit them, or paste credentials into source control.

## Local development

```powershell
npm install
Copy-Item .env.example .env.local
# Set DATABASE_URL and DATABASE_URL_UNPOOLED from Neon in .env.local
npm run db:migrate
npm run dev
```

## Deployment requirements

- Keep Vercel's Build Command at its default so the `vercel-build` script is detected and executed.
- Ensure the Neon variables are available to the build environment for Preview and Production.
- Do not override the Build Command with `next build` unless you explicitly preserve `npm run db:migrate && next build`.
- Use separate Neon branches/databases for development/preview and production where possible.
- Never edit an applied migration. Add a new numbered migration instead.

## Verification boundaries

Static migration checks can validate file inventory, table and trigger counts, migration ordering and checksums. They cannot prove that the live Neon role has all required extension permissions or that every application workflow works against the deployed database. After the first Preview deployment, inspect the migration runner logs and test registration, sessions, chat, image/media persistence, agent execution, delegation, approvals and workspace isolation. Do not promote to Production until those live tests pass.
