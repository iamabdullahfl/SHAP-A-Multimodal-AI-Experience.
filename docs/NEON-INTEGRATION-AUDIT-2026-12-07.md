# SHAP — Neon PostgreSQL Integration

SHAP uses Neon PostgreSQL as its application persistence layer. The application connects through the shared server-side database adapter and keeps database credentials out of client-side code.

## Database architecture

- The application uses the PostgreSQL driver through a server-side connection pool.
- The pooled connection string is used for application queries.
- The direct/unpooled connection string is used by the migration runner for schema changes and advisory locking.
- Database access is centralized in the server data layer.
- Multi-statement operations and explicit transactions use a single PostgreSQL client connection.
- Parameter values are bound rather than interpolated into SQL strings.

## Schema management

The deployable PostgreSQL schema is maintained in database/postgres/migrations/. The migration runner applies ordered migrations and tracks checksums in a migration ledger. The Vercel build lifecycle runs the migration command before the Next.js production build.

Keep the vercel-build script intact when changing deployment configuration. The historical SQL Server schema is retained as a source/reference artifact; SHAP's deployed application database is PostgreSQL.

## Application integration

The database supports the application's persisted users and sessions, workspaces and membership, conversations and messages, assets, provider/model configuration, agents, mission runs, execution events, and related product data.

The server-side adapter provides the compatibility layer used by existing query call sites while PostgreSQL-specific operations use PostgreSQL syntax and transaction semantics.

## Configuration

Set these values in the deployment environment and local .env.local file:

- DATABASE_URL — Neon pooled connection string for application queries.
- DATABASE_URL_UNPOOLED — Neon direct connection string for migrations.

Never commit real connection strings or credentials. Use the repository's environment-variable reference for the complete provider and deployment configuration.

## Operational guidance

- Back up the database before applying schema changes.
- Add new schema changes as ordered migrations; do not rewrite migrations that have already been applied to a shared database.
- Keep migrations idempotent where appropriate and validate schema assumptions against the target database.
- Keep application/runtime credentials separate from migration credentials when the deployment setup supports separate database roles.
- Do not log SQL bind values, credentials, cookies, authorization headers, or full connection strings.
