import { createHash, randomBytes, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";
import { appendAuditEvent } from "@/lib/server/audit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (message: string, status = 400) => NextResponse.json({ message }, { status, headers: { "Cache-Control": "no-store" } });
export async function GET() {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in first.", 401);
  if (!["owner", "admin"].includes(session.workspace.role.toLowerCase())) return fail("Workspace administrator permission is required.", 403);
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`SELECT invitation_id, email, role_name AS role, status, expires_at, created_at
        FROM shap.workspace_invitations WHERE workspace_id = @workspaceId
        ORDER BY created_at DESC;`);
    return NextResponse.json({ items: result.recordset }, { headers: { "Cache-Control": "no-store" } });
  } catch { return fail("Invitations could not be loaded. Redeploy to apply SHAP’s automatic PostgreSQL workspace migrations.", 503); }
}
export async function POST(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in first.", 401);
  if (!["owner", "admin"].includes(session.workspace.role.toLowerCase())) return fail("Workspace administrator permission is required.", 403);
  let body: { email?: unknown; role?: unknown };
  try { body = await request.json() as typeof body; } catch { return fail("Provide valid JSON."); }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const role = typeof body.role === "string" ? body.role.toLowerCase() : "member";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) return fail("Enter a valid email address.");
  if (!["admin", "member", "viewer"].includes(role)) return fail("Invitation role must be admin, member or viewer.");
  if (session.workspace.role.toLowerCase() === "admin" && role === "admin") return fail("Admins cannot invite other admins.", 403);
  if (email === session.user.email.toLowerCase()) return fail("You already belong to this workspace.", 409);
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const invitationId = randomUUID();
  try {
    const pool = await getSqlPool();
    const exists = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id).input("email", sql.NVarChar(320), email)
      .query(`SELECT TOP (1) m.membership_id FROM shap.workspace_memberships m INNER JOIN shap.users u ON u.user_id = m.user_id
        WHERE m.workspace_id = @workspaceId AND u.email = @email AND m.status = 'active';`);
    if (exists.recordset[0]) return fail("This person is already an active workspace member.", 409);
    await pool.request().input("invitationId", sql.UniqueIdentifier, invitationId).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id).input("email", sql.NVarChar(320), email).input("tokenHash", sql.VarChar(128), tokenHash).input("role", sql.NVarChar(100), role)
      .query(`UPDATE shap.workspace_invitations SET status = 'revoked' WHERE workspace_id = @workspaceId AND email = @email AND status = 'pending';
        INSERT INTO shap.workspace_invitations (invitation_id, workspace_id, invited_by_user_id, email, token_hash, status, role_name, expires_at)
        VALUES (@invitationId, @workspaceId, @userId, @email, @tokenHash, 'pending', @role, DATEADD(day, 7, SYSUTCDATETIME()));`);
    const inviteUrl = `${serverEnv.appUrl || request.nextUrl.origin}/invite?token=${encodeURIComponent(token)}`;
    const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character] || character);
    let emailSent = false;
    if (serverEnv.providers.resend && serverEnv.emailFrom) {
      const sent = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${serverEnv.providers.resend}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: serverEnv.emailFrom, to: [email], subject: `You're invited to ${session.workspace.name} on SHAP`, html: `<p>${escapeHtml(session.user.display_name)} invited you to join <strong>${escapeHtml(session.workspace.name)}</strong> on SHAP as ${escapeHtml(role)}.</p><p><a href="${inviteUrl}">Accept invitation</a></p><p>This link expires in seven days.</p>` }),
        signal: AbortSignal.timeout(12_000),
      }).catch(() => null);
      emailSent = Boolean(sent?.ok);
    }
    await appendAuditEvent({ workspaceId: session.workspace.workspace_id, actorUserId: session.user.user_id, eventType: "workspace.invitation_created", details: { email, role, email_sent: emailSent } }).catch(() => undefined);
    return NextResponse.json({ invitation_id: invitationId, email, role, status: "pending", expires_at: new Date(Date.now() + 7 * 86400_000).toISOString(), invite_url: inviteUrl, email_sent: emailSent, message: emailSent ? "Invitation email sent." : "Invitation created. Copy the invitation link and share it securely." }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const duplicate = error instanceof Error && /UQ_inv_pending|duplicate key/i.test(error.message);
    return fail(duplicate ? "A pending invitation already exists for this email." : "The invitation could not be created. Redeploy to apply the automatic PostgreSQL workspace migration and verify database connectivity.", duplicate ? 409 : 503);
  }
}
