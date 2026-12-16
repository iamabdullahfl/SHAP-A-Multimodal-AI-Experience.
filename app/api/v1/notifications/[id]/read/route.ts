import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ message: "Invalid notification identifier." }, { status: 400 });
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("id", sql.UniqueIdentifier, id).input("userId", sql.UniqueIdentifier, session.user.user_id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`UPDATE shap.user_notifications SET read_at = COALESCE(read_at, SYSUTCDATETIME())
        WHERE notification_id = @id AND user_id = @userId AND workspace_id = @workspaceId; SELECT @@ROWCOUNT AS affected;`);
    if (!result.recordset[0]?.affected) return NextResponse.json({ message: "Notification was not found." }, { status: 404 });
    return NextResponse.json({ success: true, notification_id: id });
  } catch { return NextResponse.json({ message: "Notification could not be updated. Redeploy to apply SHAP’s automatic PostgreSQL workspace migrations." }, { status: 503 }); }
}
