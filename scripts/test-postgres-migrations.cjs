const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const migrationDir = path.join(root, 'database', 'postgres', 'migrations');
const files = fs.readdirSync(migrationDir).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/i.test(name)).sort();
assert.equal(files.length, 9, 'Expected nine ordered PostgreSQL migrations.');
assert.deepEqual(files, [
  '0001_baseline.sql', '0002_integrity.sql', '0003_auth_credentials.sql', '0004_provider_catalog.sql',
  '0005_audio_models.sql', '0006_agent_runtime.sql', '0007_agent_delegation_waits.sql', '0008_workspace_operations.sql', '0009_groq_provider.sql',
]);
const baseline = fs.readFileSync(path.join(migrationDir, files[0]), 'utf8');
const sourceSchema = fs.readFileSync(path.join(root, 'database', 'NLP project schema.sql'), 'utf8');
const parseTableColumns = (text) => {
  const map = new Map();
  const tablePattern = /CREATE TABLE\s+(?:\[?shap\]?\.)?\[?(\w+)\]?\s*\((.*?)\n\s*\);/gims;
  for (const match of text.matchAll(tablePattern)) {
    const columns = [];
    for (const line of match[2].split(/\r?\n/)) {
      const trimmed = line.trim().replace(/,$/, '');
      if (!trimmed || /^(CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|INDEX)\b/i.test(trimmed)) continue;
      const column = trimmed.match(/^\[?(\w+)\]?\s+/);
      if (column) columns.push(column[1].toLowerCase());
    }
    map.set(match[1].toLowerCase(), columns);
  }
  return map;
};
const sourceColumns = parseTableColumns(sourceSchema);
const convertedColumns = parseTableColumns(baseline);
assert.equal(sourceColumns.size, 57, 'Source schema must contain 57 tables.');
assert.equal(convertedColumns.size, 57, 'Converted baseline must contain 57 tables.');
for (const [table, columns] of sourceColumns) {
  assert.ok(convertedColumns.has(table), `Converted schema is missing table ${table}.`);
  assert.deepEqual([...convertedColumns.get(table)].sort(), [...columns].sort(), `Column-name mismatch in table ${table}.`);
}
const integrity = fs.readFileSync(path.join(migrationDir, files[1]), 'utf8');
const allSql = files.map((name) => fs.readFileSync(path.join(migrationDir, name), 'utf8')).join('\n');
const tables = [...baseline.matchAll(/^CREATE TABLE\s+shap\.([a-z0-9_]+)/gim)].map((match) => match[1]);
assert.equal(tables.length, 57, 'Baseline must create all 57 source tables.');
assert.equal(new Set(tables).size, 57, 'Baseline table names must be unique.');
const sourceCounts = {
  indexes: (sourceSchema.match(/CREATE (?:UNIQUE )?INDEX/gi) || []).length,
  primaryKeys: (sourceSchema.match(/PRIMARY KEY/gi) || []).length,
  foreignKeys: (sourceSchema.match(/FOREIGN KEY/gi) || []).length,
  unique: (sourceSchema.match(/\bUNIQUE\b/gi) || []).length,
  checks: (sourceSchema.match(/\bCHECK\s*\(/gi) || []).length,
};
const convertedCounts = {
  indexes: (baseline.match(/CREATE (?:UNIQUE )?INDEX/gi) || []).length,
  primaryKeys: (baseline.match(/PRIMARY KEY/gi) || []).length,
  foreignKeys: (baseline.match(/FOREIGN KEY/gi) || []).length,
  unique: (baseline.match(/\bUNIQUE\b/gi) || []).length,
  checks: (baseline.match(/\bCHECK\s*\(/gi) || []).length,
};
assert.deepEqual(convertedCounts, sourceCounts, 'Baseline index/constraint declaration counts must match the source DDL.');
assert.equal((integrity.match(/^CREATE TRIGGER\s+/gim) || []).length, 10, 'All ten integrity triggers must be present.');
assert.match(baseline, /IX_sessions_user ON shap\.sessions\(user_id\) INCLUDE \(expires_at, revoked_at\)/, 'PostgreSQL covering index columns must be preserved.');
for (const required of ['pgcrypto', 'citext', 'CREATE SCHEMA IF NOT EXISTS shap', 'shap.is_json']) assert.ok(baseline.includes(required), `Missing baseline requirement: ${required}`);
for (const required of ["'xai'", "'cloudflare'", "'grok-4.7'", "'@cf/black-forest-labs/flux-2-klein-4b'"]) assert.ok(baseline.includes(required), `Missing provider seed: ${required}`);
const groqMigration = fs.readFileSync(path.join(migrationDir, '0009_groq_provider.sql'), 'utf8');
for (const required of ["'groq'", 'https://api.groq.com/openai/v1', 'openai/gpt-oss-120b', "status = 'disabled'"]) assert.ok(groqMigration.includes(required), `Groq migration missing ${required}.`);
for (const required of ['auth_credentials', 'agent_run_state', 'agent_run_delegations', 'user_notifications']) assert.ok(allSql.includes(required), `Missing additive schema object: ${required}`);
assert.doesNotMatch(allSql, /\b(?:GO|UNIQUEIDENTIFIER|NVARCHAR|SYSUTCDATETIME|NEWSEQUENTIALID|COL_LENGTH|OBJECT_ID)\b/i, 'PostgreSQL migrations must not retain SQL Server syntax.');
const runner = fs.readFileSync(path.join(root, 'scripts', 'migrate.mjs'), 'utf8');
for (const required of ['pg_advisory_lock', 'createHash', 'shap_schema_migrations', 'checksum', 'DATABASE_URL_UNPOOLED', 'triggerCount', 'at least 61']) assert.ok(runner.includes(required), `Migration runner missing ${required}.`);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.match(pkg.scripts['vercel-build'], /db:migrate\s+&&\s+next build/, 'Vercel build must apply migrations before Next.js build.');
assert.ok(pkg.dependencies.pg, 'PostgreSQL driver dependency must be installed.');
const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
assert.match(envExample, /^DATABASE_URL=/m);
assert.match(envExample, /^DATABASE_URL_UNPOOLED=/m);
assert.doesNotMatch(envExample, /SQLSERVER_/);
console.log(`PostgreSQL migration contract tests passed: ${tables.length} tables, 10 triggers, ${files.length} migrations, automatic Vercel initialization.`);
