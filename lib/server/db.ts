import "server-only";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { databaseConfigured, serverEnv } from "@/lib/server/env";

type QueryRows<T extends QueryResultRow = QueryResultRow> = { recordset: T[]; recordsets: T[][]; rowsAffected: number[] };
type DbExecutor = Pool | PoolClient;

type InputValue = { name: string; value: unknown };

function splitStatements(source: string) {
  const statements: string[] = [];
  let current = "";
  let quote: "'" | '"' | "`" | null = null;
  let depth = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    current += char;
    if (quote) {
      if (char === quote) {
        if (quote === "'" && next === "'") { current += next; index += 1; }
        else quote = null;
      } else if (char === "\\" && next) { current += next; index += 1; }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") { quote = char; continue; }
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === ";" && depth === 0) {
      const statement = current.slice(0, -1).trim();
      if (statement) statements.push(statement);
      current = "";
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function replaceTopWithLimit(source: string) {
  let text = source;
  const topPattern = /\bSELECT\s+(DISTINCT\s+)?TOP\s*\(\s*([^)]*?)\s*\)\s*/i;
  let guard = 0;
  while (topPattern.test(text) && guard++ < 30) {
    const match = topPattern.exec(text);
    if (!match || match.index === undefined) break;
    const topStart = match.index;
    const selectEnd = topStart + match[0].length;
    const distinct = match[1] || "";
    const limit = match[2].trim();

    // Determine whether this SELECT belongs to a parenthesized subquery. A
    // closing parenthesis only ends that subquery when the SELECT began nested;
    // parentheses in top-level WHERE expressions must not truncate the query.
    let parentDepth = 0;
    let prefixQuote: string | null = null;
    for (let index = 0; index < topStart; index += 1) {
      const char = text[index];
      const next = text[index + 1];
      if (prefixQuote) {
        if (char === prefixQuote) {
          if (prefixQuote === "'" && next === "'") index += 1;
          else prefixQuote = null;
        } else if (char === "\\" && next) index += 1;
        continue;
      }
      if (char === "'") prefixQuote = char;
      else if (char === "(") parentDepth += 1;
      else if (char === ")") parentDepth = Math.max(0, parentDepth - 1);
    }

    let depth = 0;
    let quote: string | null = null;
    let end = text.length;
    for (let index = selectEnd; index < text.length; index += 1) {
      const char = text[index];
      const next = text[index + 1];
      if (quote) {
        if (char === quote) {
          if (quote === "'" && next === "'") index += 1;
          else quote = null;
        } else if (char === "\\" && next) index += 1;
        continue;
      }
      if (char === "'") { quote = char; continue; }
      if (char === "(") depth += 1;
      else if (char === ")") {
        if (depth > 0) depth -= 1;
        else if (parentDepth > 0) { end = index; break; }
      } else if (char === ";" && depth === 0) { end = index; break; }
    }
    text = `${text.slice(0, topStart)}SELECT ${distinct}${text.slice(selectEnd, end)} LIMIT ${limit}${text.slice(end)}`;
  }
  return text;
}

/**
 * Translate SQL Server APPLY operators without rewriting ordinary closing
 * parentheses. The previous broad `) alias ON TRUE` regex also matched
 * boolean expressions immediately before LEFT/INNER JOIN, corrupting queries
 * used by authentication, model catalog, and conversation endpoints.
 */
function translateApply(source: string) {
  let text = source;
  const applyPattern = /\b(OUTER|CROSS)\s+APPLY\s*\(/gi;
  let searchFrom = 0;

  while (true) {
    applyPattern.lastIndex = searchFrom;
    const match = applyPattern.exec(text);
    if (!match) break;

    const openParen = match.index + match[0].lastIndexOf("(");
    let depth = 1;
    let quote: "'" | '"' | null = null;
    let closeParen = -1;

    for (let index = openParen + 1; index < text.length; index += 1) {
      const char = text[index];
      const next = text[index + 1];
      if (quote) {
        if (char === quote) {
          if (next === quote) index += 1;
          else quote = null;
        }
        continue;
      }
      if (char === "'" || char === '"') {
        quote = char;
      } else if (char === "(") {
        depth += 1;
      } else if (char === ")") {
        depth -= 1;
        if (depth === 0) {
          closeParen = index;
          break;
        }
      }
    }

    if (closeParen < 0) {
      throw new Error("Unable to translate APPLY: unmatched subquery parentheses.");
    }

    let aliasStart = closeParen + 1;
    while (/\s/.test(text[aliasStart] || "")) aliasStart += 1;
    const asMatch = /^AS\s+/i.exec(text.slice(aliasStart));
    if (asMatch) aliasStart += asMatch[0].length;
    const aliasMatch = /^[a-zA-Z_][\w$]*/.exec(text.slice(aliasStart));
    if (!aliasMatch) {
      throw new Error("Unable to translate APPLY: a subquery alias is required.");
    }

    const alias = aliasMatch[0];
    const kind = match[1].toUpperCase();
    const lateralJoin = kind === "OUTER" ? "LEFT JOIN LATERAL" : "CROSS JOIN LATERAL";
    const suffix = kind === "OUTER" ? ` AS ${alias} ON TRUE` : ` AS ${alias}`;
    const replacement = `${lateralJoin} ${text.slice(openParen, closeParen + 1)}${suffix}`;
    const afterAlias = aliasStart + alias.length;
    text = `${text.slice(0, match.index)}${replacement}${text.slice(afterAlias)}`;
    searchFrom = match.index + replacement.length;
  }

  return text;
}

function translateSql(source: string, inputs: InputValue[]) {
  let text = source.trim();
  text = text.replace(/^SET\s+XACT_ABORT\s+ON\s*;?/i, "");
  text = text.replace(/^BEGIN\s+TRANSACTION$/i, "BEGIN");
  text = text.replace(/^COMMIT\s+TRANSACTION$/i, "COMMIT");
  text = text.replace(/^ROLLBACK\s+TRANSACTION$/i, "ROLLBACK");
  text = text.replace(/\bOPTION\s*\(\s*MAXRECURSION\s+\d+\s*\)/gi, "");
  text = text.replace(/\bWITH\s*\(\s*(?:UPDLOCK|HOLDLOCK|ROWLOCK)(?:\s*,\s*(?:UPDLOCK|HOLDLOCK|ROWLOCK))*\s*\)/gi, "");
  text = translateApply(text);
  text = replaceTopWithLimit(text);
  text = text.replace(/\bSYSUTCDATETIME\s*\(\s*\)/gi, "CURRENT_TIMESTAMP");
  text = text.replace(/\bNEWSEQUENTIALID\s*\(\s*\)/gi, "gen_random_uuid()");
  text = text.replace(/\bNEWID\s*\(\s*\)/gi, "gen_random_uuid()");
  text = text.replace(/\bISNULL\s*\(/gi, "COALESCE(");
  text = text.replace(/\bCOUNT_BIG\s*\(/gi, "COUNT(");
  text = text.replace(/\bCAST\s*\(\s*1\s+AS\s+bit\s*\)/gi, "TRUE");
  text = text.replace(/\bCAST\s*\(\s*0\s+AS\s+bit\s*\)/gi, "FALSE");
  text = text.replace(/\bN(?=')/g, "");
  text = text.replace(/\bJSON_VALUE\s*\(\s*([\w.]+)\s*,\s*'\$\.([\w]+)'\s*\)/gi, "($1::jsonb ->> '$2')");
  text = text.replace(/\bDATEADD\s*\(\s*(day|hour|minute|second)\s*,\s*(-?\d+)\s*,\s*CURRENT_TIMESTAMP\s*\)/gi,
    (_all, unit: string, amount: string) => `(CURRENT_TIMESTAMP + (${amount} * INTERVAL '1 ${unit.toLowerCase()}'))`);
  text = text.replace(/\bOUTPUT\s+INSERTED\.([\w,\s.]+?)(?=\s+WHERE\b)/i, (_all, columns: string) => "");
  if (/\bOUTPUT\s+INSERTED\./i.test(source)) {
    const outputMatch = source.match(/\bOUTPUT\s+INSERTED\.([\w,\s.]+?)(?=\s+WHERE\b)/i);
    if (outputMatch) text = `${text.replace(/;?\s*$/, "")} RETURNING ${outputMatch[1].trim()}`;
  }
  text = text.replace(/;\s*$/, "");

  const values: unknown[] = [];
  const indexes = new Map<string, number>();
  let translated = "";
  let quote: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quote) {
      translated += char;
      if (char === quote) {
        if (quote === "'" && next === "'") { translated += next; index += 1; }
        else quote = null;
      } else if (char === "\\" && next) { translated += next; index += 1; }
      continue;
    }
    if (char === "'") { quote = char; translated += char; continue; }
    if (char === "@" && next !== "@" && /[A-Za-z_]/.test(next || "")) {
      let end = index + 2;
      while (end < text.length && /[A-Za-z0-9_]/.test(text[end])) end += 1;
      const name = text.slice(index + 1, end);
      let slot = indexes.get(name);
      if (!slot) {
        const input = inputs.find((entry) => entry.name === name);
        if (!input) throw new Error(`SQL parameter @${name} was not supplied.`);
        values.push(input.value);
        slot = values.length;
        indexes.set(name, slot);
      }
      translated += `$${slot}`;
      index = end - 1;
      continue;
    }
    translated += char;
  }
  if (/\b(DECLARE|IF\s+NOT\s+EXISTS|IF\s+EXISTS|IF\s+@|FOR\s+JSON|@@ROWCOUNT)\b/i.test(translated)) {
    throw new Error("This Neon PostgreSQL control-flow query must be rewritten as PostgreSQL before it can run.");
  }
  return { text: translated, values };
}

class ShapRequest {
  private readonly executor: DbExecutor;
  private readonly inputs: InputValue[] = [];
  constructor(executor: DbExecutor | ShapTransaction) {
    this.executor = executor instanceof ShapTransaction ? executor.executor() : executor;
  }
  input(name: string, typeOrValue: unknown, maybeValue?: unknown) {
    const value = arguments.length >= 3 ? maybeValue : typeOrValue;
    const existing = this.inputs.find((entry) => entry.name === name);
    if (existing) existing.value = value;
    else this.inputs.push({ name, value: value === undefined ? null : value });
    return this;
  }
  async query<T extends QueryResultRow = QueryResultRow>(source: string): Promise<QueryRows<T>> {
    const statements = splitStatements(source).filter((statement) => statement.trim());
    const recordsets: T[][] = [];
    const rowsAffected: number[] = [];
    let previousRowCount = 0;
    let client: PoolClient | null = null;
    let transactionOpen = false;
    const isPool = this.executor instanceof Pool;
    // A multi-statement request must use one physical connection. This is essential
    // for BEGIN/COMMIT blocks and temp tables when running on a serverless pool.
    if (isPool && (statements.length > 1 || statements.some((statement) => /^BEGIN(?:\s|$)/i.test(statement)))) {
      client = await this.executor.connect();
    }
    const executor: DbExecutor = client || this.executor;
    try {
      for (const statement of statements) {
        if (/^SELECT\s+@@ROWCOUNT\s+AS\s+(\w+)$/i.test(statement)) {
          const column = statement.match(/^SELECT\s+@@ROWCOUNT\s+AS\s+(\w+)$/i)![1];
          recordsets.push([{ [column]: previousRowCount } as T]);
          continue;
        }
        const { text, values } = translateSql(statement, this.inputs);
        const result = await executor.query(text, values);
        previousRowCount = result.rowCount ?? 0;
        rowsAffected.push(previousRowCount);
        if (result.rows.length) recordsets.push(result.rows as unknown as T[]);
        if (/^BEGIN(?:\s|$)/i.test(text)) transactionOpen = true;
        if (/^(?:COMMIT|ROLLBACK)$/i.test(text)) transactionOpen = false;
      }
      const recordset = recordsets.length ? recordsets[recordsets.length - 1] : [];
      return { recordset, recordsets, rowsAffected };
    } catch (error) {
      if (transactionOpen && client) await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      if (client) {
        if (transactionOpen) await client.query("ROLLBACK").catch(() => undefined);
        client.release();
      }
    }
  }
}

class ShapTransaction {
  private client: PoolClient | null = null;
  private readonly pool: Pool;
  constructor(pool: ShapPool) { this.pool = pool.rawPool(); }
  executor() {
    if (!this.client) throw new Error("Transaction has not started.");
    return this.client;
  }
  async begin(level: string = "READ COMMITTED") {
    if (this.client) throw new Error("Transaction already started.");
    const client = await this.pool.connect();
    this.client = client;
    const safeLevel = ["READ UNCOMMITTED", "READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"].includes(level) ? level : "READ COMMITTED";
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${safeLevel}`);
    } catch (error) {
      this.client = null;
      client.release();
      throw error;
    }
  }
  async commit() {
    if (!this.client) return;
    const client = this.client;
    this.client = null;
    try { await client.query("COMMIT"); } finally { client.release(); }
  }
  async rollback() {
    if (!this.client) return;
    const client = this.client;
    this.client = null;
    try { await client.query("ROLLBACK"); } finally { client.release(); }
  }
}

class ShapPool {
  private readonly pool: Pool;
  constructor(pool: Pool) { this.pool = pool; }
  rawPool() { return this.pool; }
  request() { return new ShapRequest(this.pool); }
  async close() { await this.pool.end(); }
}

type SqlGlobal = typeof globalThis & { __shapPgPool?: ShapPool };
const globalSql = globalThis as SqlGlobal;

export async function getSqlPool() {
  if (!databaseConfigured()) throw new Error("Neon PostgreSQL is not configured. Add DATABASE_URL in Vercel Environment Variables.");
  if (!globalSql.__shapPgPool) {
    const pool = new Pool({
      connectionString: serverEnv.databaseUrl,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
      statement_timeout: 30_000,
      application_name: "shap-vercel",
    });
    globalSql.__shapPgPool = new ShapPool(pool);
    pool.on("error", () => { globalSql.__shapPgPool = undefined; });
  }
  return globalSql.__shapPgPool;
}

export async function checkDatabase() {
  if (!databaseConfigured()) return { configured: false, reachable: false, database: null as string | null };
  try {
    const pool = await getSqlPool();
    const result = await pool.request().query<{ database_name: string }>("SELECT current_database() AS database_name");
    return { configured: true, reachable: true, database: result.recordset[0]?.database_name ?? null };
  } catch {
    return { configured: true, reachable: false, database: null };
  }
}

const scalar = (name: string) => name;
const sized = (name: string) => (..._length: number[]) => name;

export const sql = {
  UniqueIdentifier: scalar("uuid"),
  BigInt: scalar("bigint"),
  Bit: scalar("boolean"),
  Char: sized("char"),
  Decimal: sized("numeric"),
  Int: scalar("integer"),
  MAX: -1,
  NVarChar: sized("text"),
  VarChar: sized("varchar"),
  DateTime: scalar("timestamptz"),
  ISOLATION_LEVEL: { READ_UNCOMMITTED: "READ UNCOMMITTED", READ_COMMITTED: "READ COMMITTED", REPEATABLE_READ: "REPEATABLE READ", SERIALIZABLE: "SERIALIZABLE" },
  Request: ShapRequest,
  Transaction: ShapTransaction,
};
