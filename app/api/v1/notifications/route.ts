import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  const limit = Math.max(1, Math.min(50, Number(request.nextUrl.searchParams.get("limit")) || 10));
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("userId", sql.UniqueIdentifier, session.user.user_id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id).input("limit", sql.Int, limit)
      .query(`SELECT TOP (@limit) notification_id, event_type, title, body, href, read_at, created_at
        FROM shap.user_notifications WHERE user_id = @userId AND workspace_id = @workspaceId ORDER BY created_at DESC;`);
    return NextResponse.json({ items: result.recordset }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ message: "Notifications could not be loaded. Redeploy to apply SHAP’s automatic PostgreSQL workspace migrations." }, { status: 503 }); }
}
