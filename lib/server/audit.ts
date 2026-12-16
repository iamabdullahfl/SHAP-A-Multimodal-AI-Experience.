import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getSqlPool, sql } from "@/lib/server/db";

export async function appendAuditEvent(input: {
  workspaceId: string;
  actorUserId?: string | null;
  eventType: string;
  details?: Record<string, unknown>;
  traceId?: string;
}) {
  const pool = await getSqlPool();
  const eventId = randomUUID();
  const traceId = (input.traceId || randomUUID().replaceAll("-", "")).slice(0, 64);
  const details = JSON.stringify(input.details || {});
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    await new sql.Request(transaction).input("workspaceId", sql.UniqueIdentifier, input.workspaceId)
      .query("SELECT workspace_id FROM shap.workspaces WHERE workspace_id = @workspaceId FOR UPDATE;");
    const prior = await new sql.Request(transaction)
      .input("workspaceId", sql.UniqueIdentifier, input.workspaceId)
      .query<{ sequence_no: number; event_hash: string | null }>(`SELECT sequence_no, event_hash
        FROM shap.audit_events WHERE workspace_id = @workspaceId ORDER BY sequence_no DESC LIMIT 1;`);
    const sequence = Number(prior.recordset[0]?.sequence_no || 0) + 1;
    const previousHash = prior.recordset[0]?.event_hash || null;
    const eventHash = createHash("sha256").update(`${input.workspaceId}|${sequence}|${input.eventType}|${traceId}|${details}|${previousHash || ""}`).digest("hex");
    await new sql.Request(transaction)
      .input("eventId", sql.UniqueIdentifier, eventId)
      .input("workspaceId", sql.UniqueIdentifier, input.workspaceId)
      .input("actorUserId", sql.UniqueIdentifier, input.actorUserId || null)
      .input("eventType", sql.VarChar(100), input.eventType.slice(0, 100))
      .input("sequence", sql.BigInt, sequence)
      .input("traceId", sql.VarChar(64), traceId)
      .input("details", sql.NVarChar(sql.MAX), details)
      .input("previousHash", sql.Char(64), previousHash)
      .input("eventHash", sql.Char(64), eventHash)
      .query(`INSERT INTO shap.audit_events
        (audit_event_id, workspace_id, actor_user_id, event_type, sequence_no, trace_id, details, previous_hash, event_hash)
        VALUES (@eventId, @workspaceId, @actorUserId, @eventType, @sequence, @traceId, @details, @previousHash, @eventHash);`);
    await transaction.commit();
    return eventId;
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
}

export async function createNotification(input: {
  workspaceId: string;
  userId: string;
  eventType: string;
  title: string;
  body?: string;
  href?: string;
  sourceKey?: string;
}) {
  const pool = await getSqlPool();
  await pool.request()
    .input("workspaceId", sql.UniqueIdentifier, input.workspaceId)
    .input("userId", sql.UniqueIdentifier, input.userId)
    .input("eventType", sql.VarChar(100), input.eventType.slice(0, 100))
    .input("title", sql.NVarChar(200), input.title.slice(0, 200))
    .input("body", sql.NVarChar(1000), input.body?.slice(0, 1000) || null)
    .input("href", sql.NVarChar(1000), input.href?.slice(0, 1000) || null)
    .input("sourceKey", sql.NVarChar(200), input.sourceKey?.slice(0, 200) || null)
    .query(`INSERT INTO shap.user_notifications
      (workspace_id, user_id, event_type, title, body, href, source_key)
      VALUES (@workspaceId, @userId, @eventType, @title, @body, @href, @sourceKey)
      ON CONFLICT (user_id, source_key) WHERE source_key IS NOT NULL DO NOTHING;`);
}
