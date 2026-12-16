import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { appendAuditEvent } from "@/lib/server/audit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first.", code: "UNAUTHENTICATED" }, { status: 401 });
  if (!["owner", "admin"].includes(session.workspace.role.toLowerCase())) return NextResponse.json({ message: "Workspace administrator permission is required.", code: "FORBIDDEN" }, { status: 403 });
  let body: { require_approval?: unknown; retention_days?: unknown; monthly_budget_usd?: unknown };
  try { body = await request.json() as typeof body; } catch { return NextResponse.json({ message: "Provide valid JSON.", code: "INVALID_JSON" }, { status: 400 }); }
  if (body.require_approval !== undefined && typeof body.require_approval !== "boolean") return NextResponse.json({ message: "require_approval must be a boolean." }, { status: 400 });
  const retention = body.retention_days === undefined ? null : Number(body.retention_days);
  if (retention !== null && (!Number.isInteger(retention) || retention < 1 || retention > 3650)) return NextResponse.json({ message: "Retention must be between 1 and 3650 days." }, { status: 400 });
  const budget = body.monthly_budget_usd === undefined ? null : (body.monthly_budget_usd === null ? null : Number(body.monthly_budget_usd));
  if (body.monthly_budget_usd !== undefined && budget !== null && (!Number.isFinite(budget) || budget < 0 || budget > 1_000_000)) return NextResponse.json({ message: "Monthly budget must be a non-negative amount." }, { status: 400 });
  try {
    const pool = await getSqlPool();
    await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("approval", sql.Bit, typeof body.require_approval === "boolean" ? body.require_approval : null)
      .input("retention", sql.Int, retention)
      .input("budget", sql.Decimal(18, 4), budget)
      .query(`UPDATE shap.workspace_settings SET
        require_approval = COALESCE(@approval, require_approval),
        retention_days = COALESCE(@retention, retention_days),
        monthly_budget_usd = CASE WHEN @budget IS NULL THEN monthly_budget_usd ELSE @budget END,
        updated_at = SYSUTCDATETIME() WHERE workspace_id = @workspaceId;`);
    await appendAuditEvent({ workspaceId: session.workspace.workspace_id, actorUserId: session.user.user_id, eventType: "workspace.policy_settings_updated", details: { approval: body.require_approval, retention_days: retention, monthly_budget_usd: budget } }).catch(() => undefined);
    return NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ message: "Workspace settings could not be updated. Verify the workspace settings migration." }, { status: 503 }); }
}
