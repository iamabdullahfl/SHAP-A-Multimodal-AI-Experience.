import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { logDatabaseError } from "@/lib/server/db-diagnostics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ message: "Sign in to view conversations.", code: "UNAUTHENTICATED" }, { status: 401 });
    const rawLimit = Number(request.nextUrl.searchParams.get("limit") || "50");
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;
    const pool = await getSqlPool();
    const result = await pool.request()
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .input("limit", sql.Int, limit)
      .query(`SELECT TOP (@limit) conversation_id, title, created_at,
        (SELECT MAX(m.created_at) FROM shap.messages m WHERE m.conversation_id = c.conversation_id) AS updated_at
        FROM shap.conversations c
        WHERE c.workspace_id = @workspaceId AND c.archived_at IS NULL
          AND (c.created_by_user_id = @userId OR c.visibility = 'workspace')
        ORDER BY COALESCE((SELECT MAX(m.created_at) FROM shap.messages m WHERE m.conversation_id = c.conversation_id), c.created_at) DESC;`);
    return NextResponse.json({ items: result.recordset }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logDatabaseError("GET /api/v1/conversations", error);
    return NextResponse.json({ message: "Conversations could not be loaded.", code: "CONVERSATIONS_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: NextRequest) {
  let body: { title?: unknown; visibility?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ message: "Provide a valid JSON request." }, { status: 400 }); }
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 500) : "New conversation";
  const visibility = body.visibility === "workspace" ? "workspace" : "private";
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ message: "Sign in to create a conversation.", code: "UNAUTHENTICATED" }, { status: 401 });
    const conversationId = randomUUID();
    const pool = await getSqlPool();
    await pool.request()
      .input("conversationId", sql.UniqueIdentifier, conversationId)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .input("title", sql.NVarChar(500), title || "New conversation")
      .input("visibility", sql.VarChar(20), visibility)
      .query(`INSERT INTO shap.conversations (conversation_id, workspace_id, created_by_user_id, title, visibility)
        VALUES (@conversationId, @workspaceId, @userId, @title, @visibility);`);
    return NextResponse.json({ conversation_id: conversationId, title: title || "New conversation", created_at: new Date().toISOString() }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logDatabaseError("POST /api/v1/conversations", error);
    return NextResponse.json({ message: "The conversation could not be created.", code: "CONVERSATION_CREATE_FAILED" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
