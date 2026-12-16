import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { notifyDelegatedMissionTerminal } from "@/lib/server/agents/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function responseError(code: string, message: string, status: number) {
  return NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

function validId(id: string) { return /^[0-9a-f-]{36}$/i.test(id); }

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return responseError("UNAUTHENTICATED", "Sign in first.", 401);
  const { id } = await context.params;
  if (!validId(id)) return responseError("INVALID_MISSION_ID", "Mission identifier is invalid.", 400);
  try {
    const pool = await getSqlPool();
    const result = await pool.request()
      .input("missionId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`SELECT m.mission_id, m.goal AS prompt, m.status AS mission_status, m.created_at, m.cancelled_at,
          a.agent_id, a.name AS agent_name, av.version_no, av.model_id, av.configuration,
          r.run_id, r.status AS run_status, r.started_at, r.ended_at, r.error, r.trace_id,
          CASE WHEN r.status IS NOT NULL THEN r.status ELSE m.status END AS status
        FROM shap.missions m
        INNER JOIN shap.agent_versions av ON av.agent_version_id = m.agent_version_id
        INNER JOIN shap.agents a ON a.agent_id = av.agent_id
        LEFT JOIN LATERAL (
          SELECT mr.* FROM shap.mission_runs mr WHERE mr.mission_id = m.mission_id
          ORDER BY mr.attempt_no DESC LIMIT 1
        ) r ON TRUE
        WHERE m.mission_id = @missionId AND m.workspace_id = @workspaceId;`);
    const mission = result.recordset[0];
    if (!mission) return responseError("MISSION_NOT_FOUND", "Mission was not found in this workspace.", 404);
    if (!mission.run_id) return NextResponse.json({ ...mission, steps: [], events: [], tool_calls: [] }, { headers: { "Cache-Control": "no-store" } });
    const [steps, events, calls, state] = await Promise.all([
      pool.request().input("runId", sql.UniqueIdentifier, mission.run_id)
        .query(`SELECT step_id, sequence_no, kind, label, status, input, started_at, ended_at, error FROM shap.execution_steps WHERE run_id = @runId ORDER BY sequence_no;`),
      pool.request().input("runId", sql.UniqueIdentifier, mission.run_id)
        .query(`SELECT event_type, sequence_no, metrics, occurred_at FROM shap.run_events WHERE run_id = @runId ORDER BY sequence_no;`),
      pool.request().input("runId", sql.UniqueIdentifier, mission.run_id)
        .query(`SELECT tc.tool_call_id, tc.call_no, tc.arguments, tc.result, tc.status, tc.started_at, tc.ended_at, t.code AS tool_code, t.name AS tool_name, s.sequence_no
          FROM shap.tool_calls tc INNER JOIN shap.tools t ON t.tool_id = tc.tool_id INNER JOIN shap.execution_steps s ON s.step_id = tc.step_id
          WHERE s.run_id = @runId ORDER BY s.sequence_no, tc.call_no;`),
      pool.request().input("runId", sql.UniqueIdentifier, mission.run_id)
        .query<{ transcript_json: string; iteration: number; awaiting_delegations: boolean }>("SELECT transcript_json, iteration, awaiting_delegations FROM shap.agent_run_state WHERE run_id = @runId;"),
    ]);
    let transcript: unknown[] = [];
    try { transcript = JSON.parse(state.recordset[0]?.transcript_json || "[]"); } catch { transcript = []; }
    const finalMessage = [...transcript].reverse().find((item) => item && typeof item === "object" && (item as { role?: string }).role === "assistant" && typeof (item as { content?: unknown }).content === "string");
    return NextResponse.json({ ...mission, steps: steps.recordset, events: events.recordset, tool_calls: calls.recordset, iteration: state.recordset[0]?.iteration || 0, awaiting_delegations: Boolean(state.recordset[0]?.awaiting_delegations), result: finalMessage ? (finalMessage as { content: string }).content : null }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return responseError("MISSION_DETAIL_UNAVAILABLE", "Mission detail could not be loaded. Verify the SHAP PostgreSQL migrations and database connectivity.", 503);
  }
}

export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return responseError("UNAUTHENTICATED", "Sign in first.", 401);
  const { id } = await context.params;
  if (!validId(id)) return responseError("INVALID_MISSION_ID", "Mission identifier is invalid.", 400);
  try {
    const pool = await getSqlPool();
    const tx = new sql.Transaction(pool);
    let runId: string | null = null;
    let affected = 0;
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const latest = await new sql.Request(tx).input("missionId", sql.UniqueIdentifier, id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
        .query<{ run_id: string }>(`SELECT r.run_id FROM shap.mission_runs r INNER JOIN shap.missions m ON m.mission_id = r.mission_id
          WHERE r.mission_id = @missionId AND m.workspace_id = @workspaceId ORDER BY r.attempt_no DESC LIMIT 1 FOR UPDATE OF r;`);
      runId = latest.recordset[0]?.run_id || null;
      const changed = await new sql.Request(tx).input("missionId", sql.UniqueIdentifier, id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
        .query(`UPDATE shap.missions SET status = 'cancelled', cancelled_at = COALESCE(cancelled_at, CURRENT_TIMESTAMP)
          WHERE mission_id = @missionId AND workspace_id = @workspaceId AND status = 'active' RETURNING mission_id;`);
      affected = changed.recordset.length;
      if (affected === 1 && runId) {
        await new sql.Request(tx).input("runId", sql.UniqueIdentifier, runId).query(`
          CREATE TEMP TABLE shap_cancel_run_tree ON COMMIT DROP AS
          WITH RECURSIVE descendants AS (
            SELECT r.run_id, r.mission_id, 0 AS depth FROM shap.mission_runs r WHERE r.run_id = @runId
            UNION ALL
            SELECT child.run_id, child.mission_id, parent.depth + 1
            FROM descendants parent
            INNER JOIN shap.agent_run_delegations d ON d.parent_run_id = parent.run_id
            INNER JOIN shap.mission_runs child ON child.run_id = d.child_run_id
            WHERE parent.depth < 3
          ) SELECT DISTINCT run_id, mission_id FROM descendants;
          CREATE UNIQUE INDEX ON shap_cancel_run_tree(run_id);
          UPDATE shap.missions SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP
            WHERE mission_id IN (SELECT mission_id FROM shap_cancel_run_tree) AND status = 'active';
          UPDATE shap.mission_runs SET status = 'aborted', ended_at = CURRENT_TIMESTAMP,
            error = '{"message":"Cancelled by workspace user."}'
            WHERE run_id IN (SELECT run_id FROM shap_cancel_run_tree) AND status IN ('queued','running','paused');
          UPDATE shap.execution_steps es SET status = 'aborted', ended_at = CURRENT_TIMESTAMP, error = '{"message":"Mission cancelled."}'
            FROM shap_cancel_run_tree tree WHERE es.run_id = tree.run_id AND es.status IN ('queued','running');
          UPDATE shap.tool_calls tc SET status = 'blocked', ended_at = CURRENT_TIMESTAMP,
            result = '{"ok":false,"error":"Mission cancelled by workspace user."}'
            FROM shap.execution_steps es INNER JOIN shap_cancel_run_tree tree ON tree.run_id = es.run_id
            WHERE es.step_id = tc.step_id AND tc.status IN ('pending','running');
          UPDATE shap.agent_run_state SET completed_at = CURRENT_TIMESTAMP, lease_token = NULL,
            lease_expires_at = NULL, awaiting_delegations = FALSE, updated_at = CURRENT_TIMESTAMP
            WHERE run_id IN (SELECT run_id FROM shap_cancel_run_tree) AND completed_at IS NULL;
          UPDATE shap.agent_run_delegations SET status = 'cancelled'
            WHERE child_run_id IN (SELECT run_id FROM shap_cancel_run_tree) AND status IN ('queued','running');`);
        await new sql.Request(tx).input("userId", sql.UniqueIdentifier, session.user.user_id).query(`
          INSERT INTO shap.run_events (run_event_id, run_id, actor_user_id, event_type, sequence_no, metrics)
          SELECT gen_random_uuid(), tree.run_id, @userId, 'mission_cancelled', COALESCE(mx.max_sequence, 0) + 1,
            '{"source":"workspace_user","scope":"delegation_tree"}'
          FROM shap_cancel_run_tree tree
          LEFT JOIN LATERAL (SELECT MAX(sequence_no) AS max_sequence FROM shap.run_events WHERE run_id = tree.run_id) mx ON TRUE;`);
      }
      await tx.commit();
    } catch (error) { await tx.rollback().catch(() => undefined); throw error; }
    if (affected !== 1) return responseError("MISSION_NOT_CANCELLABLE", "Mission is no longer active or was not found in this workspace.", 409);
    if (runId) await notifyDelegatedMissionTerminal(runId).catch(() => undefined);
    return NextResponse.json({ mission_id: id, status: "cancelled" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return responseError("MISSION_CANCEL_FAILED", "Mission could not be cancelled. Verify PostgreSQL connectivity and migrations.", 503);
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return responseError("UNAUTHENTICATED", "Sign in first.", 401);
  const { id } = await context.params;
  if (!validId(id)) return responseError("INVALID_MISSION_ID", "Mission identifier is invalid.", 400);
  let body: { action?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return responseError("INVALID_JSON", "Provide a valid JSON request.", 400); }
  if (body.action !== "pause" && body.action !== "resume") return responseError("INVALID_ACTION", "Action must be pause or resume.", 400);

  try {
    const { send } = await import("@vercel/queue");
    const pool = await getSqlPool();
    const tx = new sql.Transaction(pool);
    let row: { run_id: string; affected: number; lease_clear?: boolean; awaiting_delegations?: boolean; resume_sequence?: number } | null = null;
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const latest = await new sql.Request(tx).input("missionId", sql.UniqueIdentifier, id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
        .query<{ run_id: string }>(`SELECT r.run_id FROM shap.mission_runs r INNER JOIN shap.missions m ON m.mission_id = r.mission_id
          WHERE r.mission_id = @missionId AND m.workspace_id = @workspaceId ORDER BY r.attempt_no DESC LIMIT 1 FOR UPDATE OF r;`);
      const runId = latest.recordset[0]?.run_id;
      if (!runId) {
        await tx.rollback();
        return responseError("MISSION_NOT_FOUND", "Mission was not found in this workspace.", 404);
      }
      if (body.action === "pause") {
        const changed = await new sql.Request(tx).input("runId", sql.UniqueIdentifier, runId)
          .query(`UPDATE shap.mission_runs SET status = 'paused' WHERE run_id = @runId AND status IN ('queued','running') RETURNING run_id;`);
        const affected = changed.recordset.length;
        if (affected === 1) {
          await new sql.Request(tx).input("runId", sql.UniqueIdentifier, runId).input("userId", sql.UniqueIdentifier, session.user.user_id)
            .query(`INSERT INTO shap.run_events (run_event_id, run_id, actor_user_id, event_type, sequence_no, metrics)
              SELECT gen_random_uuid(), @runId, @userId, 'mission_pause_requested', COALESCE(MAX(sequence_no),0)+1, '{"source":"workspace_user"}'
              FROM shap.run_events WHERE run_id = @runId;`);
        }
        row = { run_id: runId, affected };
      } else {
        const state = await new sql.Request(tx).input("runId", sql.UniqueIdentifier, runId)
          .query<{ lease_token: string | null; awaiting_delegations: boolean }>(`SELECT lease_token, awaiting_delegations FROM shap.agent_run_state
            WHERE run_id = @runId AND completed_at IS NULL FOR UPDATE;`);
        const leaseToken = state.recordset[0]?.lease_token || null;
        const awaiting = Boolean(state.recordset[0]?.awaiting_delegations);
        const changed = await new sql.Request(tx).input("runId", sql.UniqueIdentifier, runId)
          .input("canResume", sql.Bit, !leaseToken && !awaiting)
          .query(`UPDATE shap.mission_runs SET status = 'queued' WHERE run_id = @runId AND status = 'paused' AND @canResume = TRUE RETURNING run_id;`);
        const affected = changed.recordset.length;
        let resumeSequence: number | undefined;
        if (affected === 1) {
          const event = await new sql.Request(tx).input("runId", sql.UniqueIdentifier, runId).input("userId", sql.UniqueIdentifier, session.user.user_id)
            .query<{ sequence_no: number }>(`INSERT INTO shap.run_events (run_event_id, run_id, actor_user_id, event_type, sequence_no, metrics)
              SELECT gen_random_uuid(), @runId, @userId, 'mission_resume_requested', COALESCE(MAX(sequence_no),0)+1, '{"source":"workspace_user"}'
              FROM shap.run_events WHERE run_id = @runId RETURNING sequence_no;`);
          resumeSequence = event.recordset[0]?.sequence_no;
        }
        row = { run_id: runId, affected, lease_clear: !leaseToken, awaiting_delegations: awaiting, resume_sequence: resumeSequence };
      }
      await tx.commit();
    } catch (error) { await tx.rollback().catch(() => undefined); throw error; }

    if (!row) return responseError("MISSION_CONTROL_FAILED", "Mission control could not be updated.", 503);
    if (body.action === "pause") {
      if (!row.affected) return responseError("MISSION_NOT_PAUSABLE", "Only queued or running missions can be paused.", 409);
      return NextResponse.json({ mission_id: id, run_id: row.run_id, status: "paused", message: "Pause requested. An in-flight provider or tool call will finish its current operation before the agent yields." }, { headers: { "Cache-Control": "no-store" } });
    }
    if (!row.affected) return responseError("MISSION_NOT_RESUMABLE", row.awaiting_delegations ? "This agent is waiting for delegated agents to finish. It will resume automatically when they complete." : row.lease_clear ? "Mission is not paused or is already terminal." : "The active agent is still finishing an operation. Refresh shortly before resuming.", 409);
    if (!row.resume_sequence) return responseError("MISSION_RESUME_STATE_INVALID", "The resume event could not be recorded.", 503);
    try {
      const queued = await send("shap-agent-runs", { mission_id: id, run_id: row.run_id, workspace_id: session.workspace.workspace_id, user_id: session.user.user_id },
        { idempotencyKey: `${row.run_id}:resume:${row.resume_sequence}`, retentionSeconds: 86_400 });
      return NextResponse.json({ mission_id: id, run_id: row.run_id, status: "queued", queue_message_id: queued.messageId }, { status: 202, headers: { "Cache-Control": "no-store" } });
    } catch {
      await pool.request().input("runId", sql.UniqueIdentifier, row.run_id).query("UPDATE shap.mission_runs SET status = 'paused' WHERE run_id = @runId AND status = 'queued';");
      return responseError("AGENT_QUEUE_UNAVAILABLE", "Mission remains paused because Vercel Queues could not accept the resume request.", 503);
    }
  } catch {
    return responseError("MISSION_CONTROL_FAILED", "Mission control could not be updated. Verify PostgreSQL and Vercel queue connectivity.", 503);
  }
}
