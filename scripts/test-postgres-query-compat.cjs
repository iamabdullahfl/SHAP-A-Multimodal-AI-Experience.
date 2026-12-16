const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const projectRequire = createRequire(path.join(process.cwd(), 'package.json'));
let ts;
try { ts = projectRequire('typescript'); }
catch {
  const globalRoot = process.env.NODE_PATH?.split(path.delimiter).find(Boolean);
  if (!globalRoot) throw new Error('TypeScript is required.');
  ts = require(path.join(globalRoot, 'typescript'));
}
const source = fs.readFileSync(path.join(process.cwd(), 'lib/server/db.ts'), 'utf8');
const start = source.indexOf('function splitStatements(');
const end = source.indexOf('\nclass ShapRequest', start);
assert.ok(start >= 0 && end > start, 'Could not locate database compatibility helpers.');
const helperSource = `type InputValue = { name: string; value: unknown };\n${source.slice(start, end)}\nmodule.exports = { splitStatements, replaceTopWithLimit, translateSql };`;
const compiled = ts.transpileModule(helperSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const moduleObject = { exports: {} };
vm.runInNewContext(compiled, { module: moduleObject, exports: moduleObject.exports, Map, Error });
const { splitStatements, replaceTopWithLimit, translateSql } = moduleObject.exports;

const topLevel = replaceTopWithLimit("SELECT TOP (1) id FROM shap.items WHERE COALESCE(rank, 0) = 1 AND (status = 'ready' OR status = 'new');");
assert.match(topLevel, /WHERE COALESCE\(rank, 0\) = 1 AND \(status = 'ready' OR status = 'new'\) LIMIT 1;$/);

const lateral = translateSql(`SELECT m.mission_id, r.run_id FROM shap.missions m
  OUTER APPLY (SELECT TOP (1) mr.* FROM shap.mission_runs mr WHERE mr.mission_id = m.mission_id ORDER BY mr.attempt_no DESC) r
  WHERE m.mission_id = @missionId;`, [{ name: 'missionId', value: '00000000-0000-0000-0000-000000000001' }]);
assert.match(lateral.text, /LEFT JOIN LATERAL \(SELECT mr\.\* FROM shap\.mission_runs mr WHERE mr\.mission_id = m\.mission_id ORDER BY mr\.attempt_no DESC LIMIT 1\) AS? r ON TRUE/);
assert.match(lateral.text, /WHERE m\.mission_id = \$1;?$/);
assert.deepEqual(Array.from(lateral.values), ['00000000-0000-0000-0000-000000000001']);

// Regression: ordinary predicates followed by JOIN must never be rewritten as APPLY.
const ordinaryJoin = translateSql(`SELECT u.user_id FROM shap.users u
  INNER JOIN shap.workspace_memberships m ON m.user_id = u.user_id
  LEFT JOIN shap.membership_roles mr ON mr.membership_id = m.membership_id
    AND (mr.expires_at IS NULL OR mr.expires_at > SYSUTCDATETIME())
  LEFT JOIN shap.roles r ON r.role_id = mr.role_id
  WHERE u.user_id = @userId;`, [{ name: 'userId', value: 'user-1' }]);
assert.match(ordinaryJoin.text, /AND \(mr\.expires_at IS NULL OR mr\.expires_at > CURRENT_TIMESTAMP\)\s+LEFT JOIN shap\.roles r ON r\.role_id = mr\.role_id/);
assert.doesNotMatch(ordinaryJoin.text, /LEFT ON TRUE|INNER ON TRUE/);

const crossApply = translateSql(`SELECT a.agent_id, v.version_no FROM shap.agents a
  CROSS APPLY (SELECT TOP (1) version_no FROM shap.agent_versions WHERE agent_id = a.agent_id ORDER BY version_no DESC) v;`, []);
assert.match(crossApply.text, /CROSS JOIN LATERAL \(SELECT version_no FROM shap\.agent_versions WHERE agent_id = a\.agent_id ORDER BY version_no DESC LIMIT 1\) AS? v/);

const dateAndNulls = translateSql("SELECT ISNULL(COUNT_BIG(*), 0) AS total, DATEADD(minute, 30, SYSUTCDATETIME()) AS expires_at, N'hello' AS label FROM shap.items WHERE id = @id;", [{ name: 'id', value: 'x' }]);
assert.match(dateAndNulls.text, /COALESCE\(COUNT\(\*\), 0\)/);
assert.match(dateAndNulls.text, /CURRENT_TIMESTAMP \+ \(30 \* INTERVAL '1 minute'\)/);
assert.match(dateAndNulls.text, /'hello' AS label/);

const returning = translateSql("UPDATE shap.users SET display_name = @name OUTPUT INSERTED.user_id WHERE user_id = @id;", [
  { name: 'name', value: 'A' }, { name: 'id', value: 'u' },
]);
assert.match(returning.text, /RETURNING user_id/);
assert.deepEqual(Array.from(returning.values), ['A', 'u']);

// Regression: PostgreSQL cannot infer a bind parameter used only as an
// anyelement argument to json_build_object. Explicitly type the model key in
// both first-message and regeneration persistence statements.
const chatRoute = fs.readFileSync(path.join(process.cwd(), 'app/api/v1/chat/completions/route.ts'), 'utf8');
const typedModelKeyExpressions = chatRoute.match(/json_build_object\('model',\s*CAST\(@modelKey AS text\),\s*'transport',\s*'server-streamed'\)::text/g) || [];
assert.equal(typedModelKeyExpressions.length, 2, 'Both chat persistence branches must cast modelKey to text.');
const modelRequest = translateSql(`INSERT INTO shap.model_requests (request_id, workspace_id, model_id, message_id, parameters, status)
  VALUES (@requestId, @workspaceId, @modelId, @assistantMessageId,
    json_build_object('model', CAST(@modelKey AS text), 'transport', 'server-streamed')::text, 'streaming');`, [
  { name: 'assistantMessageId', value: 'assistant-id' },
  { name: 'conversationId', value: 'conversation-id' },
  { name: 'assistantSequence', value: 2 },
  { name: 'requestId', value: 'request-id' },
  { name: 'workspaceId', value: 'workspace-id' },
  { name: 'modelId', value: 'model-id' },
  { name: 'modelKey', value: 'openai/gpt-oss-120b' },
]);
assert.match(modelRequest.text, /json_build_object\('model', CAST\(\$5 AS text\), 'transport', 'server-streamed'\)::text/);
assert.deepEqual(Array.from(modelRequest.values), ['request-id', 'workspace-id', 'model-id', 'assistant-id', 'openai/gpt-oss-120b']);

// TypeScript's pg row generic must be constrained to QueryResultRow.
const dbSource = fs.readFileSync(path.join(process.cwd(), 'lib/server/db.ts'), 'utf8');
assert.match(dbSource, /type QueryRows<T extends QueryResultRow = QueryResultRow>/);
assert.match(dbSource, /async query<T extends QueryResultRow = QueryResultRow>/);

const multi = splitStatements("UPDATE shap.items SET status = 'ready'; SELECT @@ROWCOUNT AS affected;");
assert.equal(multi.length, 2);
assert.match(multi[1], /^SELECT @@ROWCOUNT AS affected$/i);
console.log('PostgreSQL query compatibility tests passed: TOP/LIMIT, LATERAL, joins, parameter typing (42P18 regression), date/null helpers, RETURNING, row counts and pg row generics.');
