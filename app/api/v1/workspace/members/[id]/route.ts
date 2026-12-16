import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { appendAuditEvent } from "@/lib/server/audit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  if (!["owner", "admin"].includes(session.workspace.role.toLowerCase())) return NextResponse.json({ message: "Workspace administrator permission is required." }, { status: 403 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ message: "Invalid membership identifier." }, { status: 400 });
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("membershipId", sql.UniqueIdentifier, id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id).input("userId", sql.UniqueIdentifier, session.user.user_id)
      .query(`UPDATE shap.workspace_memberships AS m SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP
        WHERE m.membership_id = @membershipId AND m.workspace_id = @workspaceId AND m.status = 'active'
          AND m.user_id <> @userId
          AND NOT EXISTS (SELECT 1 FROM shap.membership_roles mr INNER JOIN shap.roles r ON r.role_id = mr.role_id
            WHERE mr.membership_id = m.membership_id AND r.name = 'owner')
        RETURNING m.membership_id;`);
    if (!result.recordset.length) return NextResponse.json({ message: "Membership was not found, is already inactive, or is the workspace owner." }, { status: 409 });
    await appendAuditEvent({ workspaceId: session.workspace.workspace_id, actorUserId: session.user.user_id, eventType: "workspace.member_revoked", details: { membership_id: id } }).catch(() => undefined);
    return NextResponse.json({ success: true, membership_id: id });
  } catch { return NextResponse.json({ message: "Member access could not be revoked." }, { status: 503 }); }
}
