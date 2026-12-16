import { randomUUID } from "node:crypto";
import { send } from "@vercel/queue";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import type { AgentRunMessage } from "@/lib/server/agents/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function fail(message: string, code: string, status = 400) {
  return NextResponse.json({ message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in to view missions.", "UNAUTHENTICATED", 401);
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`SELECT m.mission_id, m.goal AS prompt, m.status AS mission_status, m.created_at, a.name AS agent_name,
          r.run_id, r.status AS run_status,
          CASE WHEN r.status IS NOT NULL THEN r.status ELSE m.status END AS status,
          r.started_at, r.ended_at
        FROM shap.missions m
        INNER JOIN shap.agent_versions av ON av.agent_version_id = m.agent_version_id
        INNER JOIN shap.agents a ON a.agent_id = av.agent_id
        OUTER APPLY (SELECT TOP (1) mr.run_id, mr.status, mr.started_at, mr.ended_at FROM shap.mission_runs mr WHERE mr.mission_id = m.mission_id ORDER BY mr.attempt_no DESC) r
        WHERE m.workspace_id = @workspaceId
        ORDER BY m.created_at DESC;`);
    return NextResponse.json({ items: result.recordset }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Mission records could not be loaded.", "MISSIONS_UNAVAILABLE", 503);
  }
}

export async function POST(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in before launching a mission.", "UNAUTHENTICATED", 401);
  let body: { prompt?: unknown; agent_id?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return fail("Provide a valid JSON request.", "INVALID_JSON"); }
  const goal = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!goal || goal.length > 20_000) return fail("Mission goals must contain 1–20,000 characters.", "INVALID_MISSION_GOAL");
  if (body.agent_id !== undefined && (typeof body.agent_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.agent_id))) return fail("The selected agent identifier is invalid.", "INVALID_AGENT_ID");
  const pool = await getSqlPool().catch(() => null);
  if (!pool) return fail("Neon PostgreSQL is unavailable.", "DATABASE_UNAVAILABLE", 503);

  const agentRequest = pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id);
  if (typeof body.agent_id === "string") agentRequest.input("agentId", sql.UniqueIdentifier, body.agent_id);
  const agent = await agentRequest.query<{ agent_version_id: string; agent_id: string; agent_name: string }>(`SELECT TOP (1) av.agent_version_id, a.agent_id, a.name AS agent_name
    FROM shap.agents a INNER JOIN shap.agent_versions av ON av.agent_id = a.agent_id
    WHERE a.workspace_id = @workspaceId AND a.archived_at IS NULL AND a.status = 'active'
      ${typeof body.agent_id === "string" ? "AND a.agent_id = @agentId" : ""}
    ORDER BY av.version_no DESC, a.created_at DESC;`);
  const selectedAgent = agent.recordset[0];
  if (!selectedAgent) return fail("Create or activate an agent before launching a mission.", "ACTIVE_AGENT_REQUIRED", 409);

  const missionId = randomUUID();
  const runId = randomUUID();
  const traceId = randomUUID().replaceAll("-", "");
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    await new sql.Request(transaction)
      .input("missionId", sql.UniqueIdentifier, missionId)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("agentVersionId", sql.UniqueIdentifier, selectedAgent.agent_version_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .input("goal", sql.NVarChar(sql.MAX), goal)
      .input("runId", sql.UniqueIdentifier, runId)
      .input("traceId", sql.VarChar(64), traceId)
      .query(`INSERT INTO shap.missions (mission_id, workspace_id, agent_version_id, created_by_user_id, goal, status)
        VALUES (@missionId, @workspaceId, @agentVersionId, @userId, @goal, 'active');
        INSERT INTO shap.mission_runs (run_id, mission_id, attempt_no, status, control_mode, trace_id)
        VALUES (@runId, @missionId, 1, 'queued', 'autonomous', @traceId);
        INSERT INTO shap.agent_run_state (run_id, transcript_json, iteration)
        VALUES (@runId, N'[]', 0);`);
    await transaction.commit();
  } catch {
    await transaction.rollback().catch(() => undefined);
    return fail("The mission could not be recorded. Redeploy to apply SHAP’s automatic PostgreSQL agent-runtime migrations.", "MISSION_CREATE_FAILED", 503);
  }

  const message: AgentRunMessage = { mission_id: missionId, run_id: runId, workspace_id: session.workspace.workspace_id, user_id: session.user.user_id };
  try {
    const queued = await send("shap-agent-runs", message, { idempotencyKey: runId, retentionSeconds: 86_400 });
    return NextResponse.json({ mission_id: missionId, run_id: runId, status: "queued", queue_message_id: queued.messageId, agent_name: selectedAgent.agent_name, message: "Mission queued for durable Vercel agent execution. It can continue after you close this page." }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch {
    await pool.request().input("missionId", sql.UniqueIdentifier, missionId).input("runId", sql.UniqueIdentifier, runId)
      .input("error", sql.NVarChar(sql.MAX), JSON.stringify({ message: "Vercel Queues could not accept the mission. Ensure the deployment is connected to a Vercel project and the queue trigger is configured." }))
      .query(`UPDATE shap.mission_runs SET status = 'failed', ended_at = SYSUTCDATETIME(), error = @error WHERE run_id = @runId;
        UPDATE shap.missions SET status = 'completed' WHERE mission_id = @missionId;
        UPDATE shap.agent_run_state SET completed_at = SYSUTCDATETIME(), lease_token = NULL, lease_expires_at = NULL WHERE run_id = @runId;`);
    return fail("The mission was saved but Vercel Queues did not accept it. Deploy the project with the configured queue trigger and verify Vercel OIDC access, then submit again.", "AGENT_QUEUE_UNAVAILABLE", 503);
  }
}
