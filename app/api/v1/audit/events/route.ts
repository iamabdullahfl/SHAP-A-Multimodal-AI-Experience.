import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  const limit = Math.max(1, Math.min(200, Number(request.nextUrl.searchParams.get("limit")) || 100));
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id).input("limit", sql.Int, limit)
      .query(`SELECT TOP (@limit) ae.audit_event_id AS event_id, ae.event_type, ae.details,
          u.email AS actor_email, ae.occurred_at AS created_at, ae.trace_id,
          JSON_VALUE(ae.details, '$.summary') AS summary,
          JSON_VALUE(ae.details, '$.outcome') AS outcome
        FROM shap.audit_events ae LEFT JOIN shap.users u ON u.user_id = ae.actor_user_id
        WHERE ae.workspace_id = @workspaceId ORDER BY ae.sequence_no DESC;`);
    const items = result.recordset.map((item) => {
      let details: Record<string, unknown> = {};
      try { details = typeof item.details === "string" ? JSON.parse(item.details) : item.details || {}; } catch { /* keep safe empty details */ }
      return { ...item, details, subject_type: typeof details.subject_type === "string" ? details.subject_type : "workspace" };
    });
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ message: "Audit events could not be loaded." }, { status: 503 }); }
}
