import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`SELECT m.membership_id, u.user_id, u.display_name AS full_name, u.email, m.status,
          m.joined_at, COALESCE(role.name, N'member') AS role
        FROM shap.workspace_memberships m INNER JOIN shap.users u ON u.user_id = m.user_id
        OUTER APPLY (SELECT TOP (1) r.name FROM shap.membership_roles mr INNER JOIN shap.roles r ON r.role_id = mr.role_id
          WHERE mr.membership_id = m.membership_id AND (mr.expires_at IS NULL OR mr.expires_at > SYSUTCDATETIME())
          ORDER BY CASE WHEN r.name = N'owner' THEN 0 WHEN r.name = N'admin' THEN 1 ELSE 2 END) role
        WHERE m.workspace_id = @workspaceId AND m.status IN ('active','suspended')
        ORDER BY CASE WHEN role.name = N'owner' THEN 0 WHEN role.name = N'admin' THEN 1 ELSE 2 END, u.display_name;`);
    return NextResponse.json({ items: result.recordset }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ message: "Workspace members could not be loaded." }, { status: 503 }); }
}
