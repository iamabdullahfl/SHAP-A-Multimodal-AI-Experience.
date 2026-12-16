import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { appendAuditEvent } from "@/lib/server/audit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ message: "Invalid action identifier." }, { status: 400 });
  let body: { decision?: unknown; reason?: unknown };
  try { body = await request.json() as typeof body; } catch { return NextResponse.json({ message: "Provide valid JSON." }, { status: 400 }); }
  const decision = body.decision === "approved" || body.decision === "approve" ? "approve" : body.decision === "rejected" || body.decision === "deny" ? "deny" : null;
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : null;
  if (!decision) return NextResponse.json({ message: "Decision must be approved or rejected." }, { status: 400 });
  if (!["owner", "admin"].includes(session.workspace.role.toLowerCase())) return NextResponse.json({ message: "Only workspace owners or admins may decide approval requests." }, { status: 403 });
  const pool = await getSqlPool().catch(() => null);
  if (!pool) return NextResponse.json({ message: "The database is unavailable." }, { status: 503 });
  const tx = new sql.Transaction(pool);
  try {
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const gate = await new sql.Request(tx).input("actionId", sql.UniqueIdentifier, id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query<{ gate_id: string; payload_hash: string; required_approvals: number; expires_at: Date; requested_by_user_id: string }>(`SELECT ag.gate_id, ar.payload_hash, ag.required_approvals, ag.expires_at, m.created_by_user_id AS requested_by_user_id
        FROM shap.action_requests ar INNER JOIN shap.approval_gates ag ON ag.action_id = ar.action_id
        INNER JOIN shap.tool_calls tc ON tc.tool_call_id = ar.tool_call_id INNER JOIN shap.execution_steps es ON es.step_id = tc.step_id
        INNER JOIN shap.mission_runs mr ON mr.run_id = es.run_id INNER JOIN shap.missions m ON m.mission_id = mr.mission_id
        WHERE ar.action_id = @actionId AND ar.workspace_id = @workspaceId AND ar.status = 'awaiting_approval' AND ag.status = 'pending'
        FOR UPDATE OF ar, ag;`);
    const row = gate.recordset[0];
    if (!row) { await tx.rollback(); return NextResponse.json({ message: "Pending action approval was not found." }, { status: 404 }); }
    if (row.requested_by_user_id === session.user.user_id) { await tx.rollback(); return NextResponse.json({ message: "The mission requester cannot approve their own action." }, { status: 403 }); }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await new sql.Request(tx).input("actionId", sql.UniqueIdentifier, id).input("gateId", sql.UniqueIdentifier, row.gate_id)
        .query("UPDATE shap.approval_gates SET status = 'expired', closed_at = SYSUTCDATETIME() WHERE gate_id = @gateId; UPDATE shap.action_requests SET status = 'expired' WHERE action_id = @actionId;");
      await tx.commit(); return NextResponse.json({ message: "This approval expired." }, { status: 410 });
    }
    await new sql.Request(tx).input("gateId", sql.UniqueIdentifier, row.gate_id).input("userId", sql.UniqueIdentifier, session.user.user_id).input("payloadHash", sql.Char(64), row.payload_hash).input("decision", sql.VarChar(10), decision).input("reason", sql.NVarChar(1000), reason)
      .query(`INSERT INTO shap.approval_decisions (gate_id, approver_user_id, payload_hash, decision, reason)
        VALUES (@gateId, @userId, @payloadHash, @decision, @reason);`);
    if (decision === "deny") {
      await new sql.Request(tx).input("gateId", sql.UniqueIdentifier, row.gate_id).input("actionId", sql.UniqueIdentifier, id)
        .query("UPDATE shap.approval_gates SET status = 'denied', closed_at = SYSUTCDATETIME() WHERE gate_id = @gateId; UPDATE shap.action_requests SET status = 'denied' WHERE action_id = @actionId;");
    } else {
      const approvals = await new sql.Request(tx).input("gateId", sql.UniqueIdentifier, row.gate_id)
        .query<{ count: number }>("SELECT COUNT(*)::int AS count FROM shap.approval_decisions WHERE gate_id = @gateId AND decision = 'approve';");
      if ((approvals.recordset[0]?.count || 0) >= row.required_approvals) {
        await new sql.Request(tx).input("gateId", sql.UniqueIdentifier, row.gate_id).input("actionId", sql.UniqueIdentifier, id)
          .query("UPDATE shap.approval_gates SET status = 'approved', closed_at = CURRENT_TIMESTAMP WHERE gate_id = @gateId; UPDATE shap.action_requests SET status = 'approved' WHERE action_id = @actionId;");
      }
    }
    await tx.commit();
    await appendAuditEvent({ workspaceId: session.workspace.workspace_id, actorUserId: session.user.user_id, eventType: `sentinel.action_${decision}d`, details: { action_id: id, gate_id: row.gate_id, decision } }).catch(() => undefined);
    return NextResponse.json({ action_request_id: id, decision, status: decision === "deny" ? "denied" : "decision_recorded", message: "Decision recorded. Approval does not itself dispatch or execute the external action." });
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    const duplicate = error instanceof Error && /UQ_decisions_gate_user|duplicate key/i.test(error.message);
    return NextResponse.json({ message: duplicate ? "You have already decided this approval." : "The approval decision could not be saved." }, { status: duplicate ? 409 : 503 });
  }
}
