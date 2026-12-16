import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ message: "Sign in to view messages.", code: "UNAUTHENTICATED" }, { status: 401 });
    const { id } = await context.params;
    const pool = await getSqlPool();
    const access = await pool.request()
      .input("conversationId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .query(`SELECT TOP (1) conversation_id FROM shap.conversations WHERE conversation_id = @conversationId
        AND workspace_id = @workspaceId AND archived_at IS NULL
        AND (created_by_user_id = @userId OR visibility = 'workspace');`);
    if (!access.recordset.length) return NextResponse.json({ message: "Conversation not found.", code: "CONVERSATION_NOT_FOUND" }, { status: 404 });
    const result = await pool.request().input("conversationId", sql.UniqueIdentifier, id)
      .query(`SELECT message_id, role, content, created_at FROM shap.messages
        WHERE conversation_id = @conversationId AND status = 'complete' ORDER BY sequence_no ASC;`);
    return NextResponse.json({ items: result.recordset.map((row) => ({ ...row, id: row.message_id, createdAt: row.created_at })) }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "Messages could not be loaded.", code: "MESSAGES_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
