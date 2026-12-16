import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const here = dirname(fileURLToPath(import.meta.url));
const migrationsDirectory = join(here, '..', 'database', 'postgres', 'migrations');
const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL || process.env.POSTGRES_URL;

if (!connectionString) {
  console.error('Database migration cannot start: set DATABASE_URL_UNPOOLED (or POSTGRES_URL_NON_POOLING) and DATABASE_URL.');
  process.exit(1);
}

const client = new Client({
  connectionString,
  application_name: 'shap-schema-migrator',
  connectionTimeoutMillis: 15000,
  query_timeout: 120000,
  statement_timeout: 120000,
  keepAlive: true,
});

const lockName = 'shap:postgres:migrations:v1';
let locked = false;

try {
  await client.connect();
  await client.query('SELECT pg_advisory_lock(hashtext($1))', [lockName]);
  locked = true;

  await client.query(`
    CREATE TABLE IF NOT EXISTS public.shap_schema_migrations (
      migration_name text PRIMARY KEY,
      checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const files = (await readdir(migrationsDirectory))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/i.test(name))
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) throw new Error(`No migration files found in ${migrationsDirectory}`);

  const appliedResult = await client.query('SELECT migration_name, checksum FROM public.shap_schema_migrations');
  const applied = new Map(appliedResult.rows.map((row) => [row.migration_name, row.checksum]));

  for (const filename of files) {
    const sql = await readFile(join(migrationsDirectory, filename), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const previousChecksum = applied.get(filename);

    if (previousChecksum) {
      if (previousChecksum !== checksum) {
        throw new Error(`Applied migration ${filename} was modified. Add a new migration instead of editing an applied migration.`);
      }
      console.log(`Already applied: ${filename}`);
      continue;
    }

    console.log(`Applying: ${filename}`);
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query(
        'INSERT INTO public.shap_schema_migrations (migration_name, checksum) VALUES ($1, $2)',
        [filename, checksum],
      );
      await client.query('COMMIT');
      console.log(`Applied: ${filename}`);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw new Error(`Migration ${filename} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }

  const tableCount = await client.query(`
    SELECT COUNT(*)::int AS count
    FROM information_schema.tables
    WHERE table_schema = 'shap' AND table_type = 'BASE TABLE'
  `);
  if (Number(tableCount.rows[0]?.count ?? 0) < 61) {
    throw new Error(`Schema verification failed: expected at least 61 SHAP tables (57 baseline plus 4 extension tables), found ${tableCount.rows[0]?.count ?? 0}.`);
  }
  const triggerCount = await client.query(`
    SELECT COUNT(*)::int AS count
    FROM pg_trigger t
    INNER JOIN pg_class c ON c.oid = t.tgrelid
    INNER JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'shap' AND NOT t.tgisinternal
  `);
  if (Number(triggerCount.rows[0]?.count ?? 0) < 10) {
    throw new Error(`Integrity verification failed: expected at least 10 SHAP integrity triggers, found ${triggerCount.rows[0]?.count ?? 0}.`);
  }
  const requiredTables = ['auth_credentials', 'agent_run_state', 'agent_run_delegations', 'user_notifications'];
  const required = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'shap' AND table_name = ANY($1::text[])`, [requiredTables]);
  const found = new Set(required.rows.map((row) => row.table_name));
  const missing = requiredTables.filter((name) => !found.has(name));
  if (missing.length) throw new Error(`Additive schema verification failed; missing: ${missing.join(', ')}.`);

  const providerCount = await client.query(`SELECT COUNT(*)::int AS count FROM shap.model_providers WHERE code IN ('groq','cloudflare') AND status = 'active'`);
  if (Number(providerCount.rows[0]?.count ?? 0) !== 2) throw new Error('Provider verification failed: active Groq and Cloudflare provider records are required.');

  const migrationCount = await client.query('SELECT COUNT(*)::int AS count FROM public.shap_schema_migrations');
  console.log(`SHAP PostgreSQL ready: ${tableCount.rows[0].count} tables (57 baseline + 4 extensions), ${triggerCount.rows[0].count} integrity triggers, ${migrationCount.rows[0].count} migrations applied.`);
} catch (error) {
  console.error(error instanceof Error ? error.stack || error.message : error);
  process.exitCode = 1;
} finally {
  if (locked) await client.query('SELECT pg_advisory_unlock(hashtext($1))', [lockName]).catch(() => undefined);
  await client.end().catch(() => undefined);
}
