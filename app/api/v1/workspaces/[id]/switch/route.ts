import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession, hashToken } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ message: "Invalid workspace identifier." }, { status: 400 });
  const store = await cookies(); const token = store.get("shap_session")?.value;
  if (!token) return NextResponse.json({ message: "Session expired." }, { status: 401 });
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("workspaceId", sql.UniqueIdentifier, id).input("userId", sql.UniqueIdentifier, session.user.user_id).input("tokenHash", sql.VarChar(128), hashToken(token))
      .query(`UPDATE shap.sessions AS s SET active_workspace_id = @workspaceId
        WHERE s.token_hash = @tokenHash AND s.user_id = @userId AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP
          AND EXISTS (SELECT 1 FROM shap.workspaces w
            INNER JOIN shap.workspace_memberships m ON m.workspace_id = w.workspace_id
            WHERE w.workspace_id = @workspaceId AND w.status = 'active'
              AND m.user_id = @userId AND m.status = 'active')
        RETURNING s.session_id;`);
    if (!result.recordset.length) return NextResponse.json({ message: "You do not have active access to that workspace." }, { status: 403 });
    return NextResponse.json({ success: true, workspace_id: id }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ message: "Workspace could not be switched." }, { status: 503 }); }
}
