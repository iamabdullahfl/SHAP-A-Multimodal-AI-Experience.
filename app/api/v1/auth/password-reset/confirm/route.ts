import { NextRequest, NextResponse } from "next/server";
import { hashPassword, hashToken } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: { token?: unknown; password?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ message: "Provide a valid JSON request." }, { status: 400 }); }
  const token = typeof body.token === "string" ? body.token : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (token.length < 24 || token.length > 200) return NextResponse.json({ message: "This reset link is invalid or expired.", code: "RESET_TOKEN_INVALID" }, { status: 400 });
  if (password.length < 10 || password.length > 256) return NextResponse.json({ message: "Use a password between 10 and 256 characters.", code: "INVALID_PASSWORD" }, { status: 400 });
  try {
    const pool = await getSqlPool();
    const tokenHash = hashToken(token);
    const passwordHash = await hashPassword(password);
    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const consumed = await new sql.Request(transaction).input("tokenHash", sql.Char(64), tokenHash)
        .input("passwordHash", sql.VarChar(255), passwordHash)
        .query<{ user_id: string }>(`UPDATE shap.auth_credentials
          SET password_hash = @passwordHash, password_updated_at = SYSUTCDATETIME(),
              password_reset_token_hash = NULL, password_reset_expires_at = NULL, updated_at = SYSUTCDATETIME()
          OUTPUT INSERTED.user_id
          WHERE password_reset_token_hash = @tokenHash AND password_reset_expires_at > SYSUTCDATETIME();`);
      const credential = consumed.recordset[0];
      if (!credential) {
        await transaction.rollback();
        return NextResponse.json({ message: "This reset link is invalid or expired. Request a new one.", code: "RESET_TOKEN_INVALID" }, { status: 400 });
      }
      await new sql.Request(transaction).input("userId", sql.UniqueIdentifier, credential.user_id)
        .query("UPDATE shap.sessions SET revoked_at = SYSUTCDATETIME() WHERE user_id = @userId AND revoked_at IS NULL;");
      await transaction.commit();
    } catch (error) { try { await transaction.rollback(); } catch { /* closed transaction */ } throw error; }
    return NextResponse.json({ message: "Your password has been updated. Sign in with your new password." }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "Password reset could not be completed. Try requesting a new reset link.", code: "RESET_CONFIRM_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
