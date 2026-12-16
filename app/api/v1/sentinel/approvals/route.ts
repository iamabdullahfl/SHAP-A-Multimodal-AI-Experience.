import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  const status = request.nextUrl.searchParams.get("status") || "pending";
  if (status !== "pending") return NextResponse.json({ items: [] });
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id).input("userId", sql.UniqueIdentifier, session.user.user_id)
      .query(`SELECT ar.action_id AS action_request_id, ar.risk_level, ar.status,
          ar.created_at, ag.gate_id, ag.required_approvals, ag.expires_at,
          tc.arguments AS action_arguments, t.name AS tool_name, m.created_by_user_id AS requested_by_user_id,
          (SELECT COUNT_BIG(*) FROM shap.approval_decisions d WHERE d.gate_id = ag.gate_id AND d.decision = 'approve') AS approvals_received
        FROM shap.action_requests ar INNER JOIN shap.approval_gates ag ON ag.action_id = ar.action_id
        INNER JOIN shap.tool_calls tc ON tc.tool_call_id = ar.tool_call_id
        INNER JOIN shap.tools t ON t.tool_id = tc.tool_id
        INNER JOIN shap.execution_steps es ON es.step_id = tc.step_id
        INNER JOIN shap.mission_runs mr ON mr.run_id = es.run_id
        INNER JOIN shap.missions m ON m.mission_id = mr.mission_id
        WHERE ar.workspace_id = @workspaceId AND ar.status = 'awaiting_approval' AND ag.status = 'pending'
          AND ag.expires_at > SYSUTCDATETIME() AND m.created_by_user_id <> @userId
          AND NOT EXISTS (SELECT 1 FROM shap.approval_decisions d WHERE d.gate_id = ag.gate_id AND d.approver_user_id = @userId)
        ORDER BY ar.created_at ASC;`);
    const items = result.recordset.map((row) => ({ ...row, title: `${row.tool_name} action`, description: `Risk: ${row.risk_level}. Review the requested tool action before deciding.`, action_type: row.tool_name }));
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ message: "Approval requests could not be loaded." }, { status: 503 }); }
}
