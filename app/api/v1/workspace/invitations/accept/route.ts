import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession, hashToken } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { appendAuditEvent } from "@/lib/server/audit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in with the invited email address before accepting." }, { status: 401 });
  let body: { token?: unknown };
  try { body = await request.json() as typeof body; } catch { return NextResponse.json({ message: "Provide valid JSON." }, { status: 400 }); }
  const token = typeof body.token === "string" ? body.token : "";
  if (token.length < 20 || token.length > 200) return NextResponse.json({ message: "Invitation token is invalid." }, { status: 400 });
  const tokenHash = createHash("sha256").update(token).digest("hex");
  try {
    const pool = await getSqlPool(); const tx = new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const found = await new sql.Request(tx).input("tokenHash", sql.VarChar(128), tokenHash).input("email", sql.NVarChar(320), session.user.email)
        .query<{ invitation_id: string; workspace_id: string; role_name: string; status: string; invited_by_user_id: string }>(`SELECT invitation_id, workspace_id, role_name, status, invited_by_user_id
          FROM shap.workspace_invitations
          WHERE token_hash = @tokenHash AND email = @email AND status = 'pending' AND expires_at > CURRENT_TIMESTAMP
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE;`);
      const invitation = found.recordset[0];
      if (!invitation) { await tx.rollback(); return NextResponse.json({ message: "Invitation is invalid, expired, already used or belongs to another email address." }, { status: 404 }); }
      const membership = await new sql.Request(tx).input("workspaceId", sql.UniqueIdentifier, invitation.workspace_id).input("userId", sql.UniqueIdentifier, session.user.user_id)
        .query<{ membership_id: string }>(`SELECT membership_id FROM shap.workspace_memberships WHERE workspace_id = @workspaceId AND user_id = @userId;`);
      let membershipId = membership.recordset[0]?.membership_id;
      if (membershipId) {
        await new sql.Request(tx).input("membershipId", sql.UniqueIdentifier, membershipId).query("UPDATE shap.workspace_memberships SET status = 'active', joined_at = SYSUTCDATETIME(), revoked_at = NULL WHERE membership_id = @membershipId;");
      } else {
        membershipId = (await new sql.Request(tx).input("workspaceId", sql.UniqueIdentifier, invitation.workspace_id).input("userId", sql.UniqueIdentifier, session.user.user_id)
          .query<{ membership_id: string }>(`INSERT INTO shap.workspace_memberships (workspace_id, user_id, status, joined_at)
            VALUES (@workspaceId, @userId, 'active', CURRENT_TIMESTAMP) RETURNING membership_id;`)).recordset[0].membership_id;
      }
      const role = ["admin", "member", "viewer"].includes(invitation.role_name) ? invitation.role_name : "member";
      let roleId = (await new sql.Request(tx).input("workspaceId", sql.UniqueIdentifier, invitation.workspace_id).input("role", sql.NVarChar(100), role)
        .query<{ role_id: string }>("SELECT TOP (1) role_id FROM shap.roles WHERE workspace_id = @workspaceId AND name = @role;")).recordset[0]?.role_id;
      if (!roleId) roleId = (await new sql.Request(tx).input("workspaceId", sql.UniqueIdentifier, invitation.workspace_id).input("role", sql.NVarChar(100), role)
        .query<{ role_id: string }>(`INSERT INTO shap.roles (workspace_id, name, description, is_system)
          VALUES (@workspaceId, @role, 'Workspace role.', FALSE) RETURNING role_id;`)).recordset[0].role_id;
      await new sql.Request(tx).input("membershipId", sql.UniqueIdentifier, membershipId).input("roleId", sql.UniqueIdentifier, roleId).input("grantorId", sql.UniqueIdentifier, invitation.invited_by_user_id)
        .query(`DELETE FROM shap.membership_roles AS mr USING shap.roles AS r
          WHERE r.role_id = mr.role_id AND mr.membership_id = @membershipId AND r.name <> 'owner';
          INSERT INTO shap.membership_roles (membership_id, role_id, granted_by_user_id)
          VALUES (@membershipId, @roleId, @grantorId);`);
      await new sql.Request(tx).input("invitationId", sql.UniqueIdentifier, invitation.invitation_id).input("membershipId", sql.UniqueIdentifier, membershipId)
        .query("UPDATE shap.workspace_invitations SET status = 'accepted', accepted_at = SYSUTCDATETIME(), accepted_membership_id = @membershipId WHERE invitation_id = @invitationId;");
      await tx.commit();
      const cookieStore = await cookies();
      const sessionToken = cookieStore.get("shap_session")?.value;
      if (sessionToken) {
        await pool.request().input("tokenHash", sql.VarChar(128), hashToken(sessionToken)).input("workspaceId", sql.UniqueIdentifier, invitation.workspace_id)
          .query("UPDATE shap.sessions SET active_workspace_id = @workspaceId WHERE token_hash = @tokenHash AND revoked_at IS NULL;");
      }
      await appendAuditEvent({ workspaceId: invitation.workspace_id, actorUserId: session.user.user_id, eventType: "workspace.invitation_accepted", details: { invitation_id: invitation.invitation_id, role } }).catch(() => undefined);
      return NextResponse.json({ success: true, workspace_id: invitation.workspace_id, membership_id: membershipId, role });
    } catch (error) { await tx.rollback().catch(() => undefined); throw error; }
  } catch { return NextResponse.json({ message: "Invitation could not be accepted." }, { status: 503 }); }
}
