import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { serverEnv } from "@/lib/server/env";
import { getSqlPool, sql } from "@/lib/server/db";
import { hashToken } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: { email?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ message: "Provide a valid JSON request." }, { status: 400 }); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
    return NextResponse.json({ message: "Enter a valid email address.", code: "INVALID_EMAIL" }, { status: 400 });
  }
  if (!serverEnv.providers.resend || !serverEnv.emailFrom || !serverEnv.appUrl) {
    return NextResponse.json({ message: "Password reset email is not configured yet. Add RESEND_API_KEY, EMAIL_FROM and APP_URL in Vercel Environment Variables, then redeploy.", code: "EMAIL_NOT_CONFIGURED" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const pool = await getSqlPool();
    const found = await pool.request().input("email", sql.NVarChar(320), email)
      .query<{ user_id: string }>(`SELECT TOP (1) u.user_id FROM shap.users u
        INNER JOIN shap.auth_identities ai ON ai.user_id = u.user_id AND ai.provider = N'password'
        INNER JOIN shap.auth_credentials ac ON ac.user_id = u.user_id
        WHERE u.email = @email AND u.status = 'active';`);
    const user = found.recordset[0];
    if (user) {
      const rawToken = randomBytes(32).toString("base64url");
      const tokenHash = hashToken(rawToken);
      await pool.request().input("userId", sql.UniqueIdentifier, user.user_id)
        .input("tokenHash", sql.Char(64), tokenHash)
        .query(`UPDATE shap.auth_credentials SET password_reset_token_hash = @tokenHash,
          password_reset_expires_at = DATEADD(minute, 30, SYSUTCDATETIME()), updated_at = SYSUTCDATETIME()
          WHERE user_id = @userId;`);
      const resetUrl = new URL(`/reset-password/confirm?token=${encodeURIComponent(rawToken)}`, serverEnv.appUrl).toString();
      const send = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${serverEnv.providers.resend}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: serverEnv.emailFrom,
          to: [email],
          subject: "Reset your SHAP password",
          html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#20243a"><h2>Reset your SHAP password</h2><p>Use the secure link below to choose a new password. This link expires in 30 minutes.</p><p><a href="${resetUrl}" style="display:inline-block;padding:12px 18px;background:#5752dc;color:#fff;text-decoration:none;border-radius:8px">Reset password</a></p><p>If you did not request this, you can ignore this message.</p></div>`,
        }),
      });
      if (!send.ok) return NextResponse.json({ message: "The reset email could not be sent. Verify the Resend sender configuration and try again.", code: "EMAIL_SEND_FAILED" }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ message: "If an account exists for this email, a password reset link has been sent." }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "Password reset is temporarily unavailable. Try again later.", code: "RESET_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
