import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: Context) {
  let body: { title?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ message: "Provide a valid JSON request." }, { status: 400 }); }
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 500) return NextResponse.json({ message: "Conversation title must be 1–500 characters.", code: "INVALID_TITLE" }, { status: 400 });
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ message: "Sign in to update conversations.", code: "UNAUTHENTICATED" }, { status: 401 });
    const { id } = await context.params;
    const pool = await getSqlPool();
    const result = await pool.request()
      .input("conversationId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .input("title", sql.NVarChar(500), title)
      .query(`UPDATE shap.conversations SET title = @title
        OUTPUT INSERTED.conversation_id AS conversation_id
        WHERE conversation_id = @conversationId AND workspace_id = @workspaceId
          AND created_by_user_id = @userId AND archived_at IS NULL;`);
    if (!result.recordset.length) return NextResponse.json({ message: "Conversation not found or you cannot change its title.", code: "CONVERSATION_NOT_FOUND" }, { status: 404 });
    return NextResponse.json({ conversation_id: id, title }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "The conversation title could not be saved.", code: "CONVERSATION_UPDATE_FAILED" }, { status: 503 });
  }
}

export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ message: "Sign in to delete conversations.", code: "UNAUTHENTICATED" }, { status: 401 });
    const { id } = await context.params;
    const pool = await getSqlPool();
    const result = await pool.request()
      .input("conversationId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .query(`UPDATE shap.conversations SET archived_at = SYSUTCDATETIME()
        OUTPUT INSERTED.conversation_id AS conversation_id
        WHERE conversation_id = @conversationId AND workspace_id = @workspaceId
          AND created_by_user_id = @userId AND archived_at IS NULL;`);
    if (!result.recordset.length) return NextResponse.json({ message: "Conversation not found or you cannot archive it.", code: "CONVERSATION_NOT_FOUND" }, { status: 404 });
    return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "The conversation could not be archived.", code: "CONVERSATION_DELETE_FAILED" }, { status: 503 });
  }
}
