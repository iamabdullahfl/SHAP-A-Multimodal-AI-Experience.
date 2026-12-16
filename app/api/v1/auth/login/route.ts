import { NextRequest, NextResponse } from "next/server";
import { getSqlPool, sql } from "@/lib/server/db";
import { issueSession, verifyPassword } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: { email?: unknown; password?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ message: "Provide a valid JSON request.", code: "INVALID_JSON" }, { status: 400 }); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password || email.length > 320 || password.length > 256) return NextResponse.json({ message: "Enter your email and password.", code: "INVALID_CREDENTIALS" }, { status: 400 });

  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("email", sql.NVarChar(320), email).query<{
      user_id: string; identity_id: string; password_hash: string; email: string; display_name: string; workspace_id: string;
    }>(`
      SELECT TOP (1) u.user_id, ai.identity_id, ac.password_hash, u.email, u.display_name, w.workspace_id
      FROM shap.users u
      INNER JOIN shap.auth_identities ai ON ai.user_id = u.user_id AND ai.provider = N'password' AND ai.provider_subject = @email
      INNER JOIN shap.auth_credentials ac ON ac.user_id = u.user_id
      INNER JOIN shap.workspace_memberships m ON m.user_id = u.user_id AND m.status = 'active'
      INNER JOIN shap.workspaces w ON w.workspace_id = m.workspace_id AND w.status = 'active'
      WHERE u.email = @email AND u.status = 'active'
      ORDER BY CASE WHEN w.owner_user_id = u.user_id THEN 0 ELSE 1 END, m.joined_at ASC;`);
    const user = result.recordset[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return NextResponse.json({ message: "Email or password is incorrect.", code: "INVALID_CREDENTIALS" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    await issueSession(user.user_id, user.identity_id, user.workspace_id);
    return NextResponse.json({ authenticated: true, user: { user_id: user.user_id, email: user.email, display_name: user.display_name } }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "Sign-in is temporarily unavailable. Verify the database setup and try again.", code: "AUTH_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
