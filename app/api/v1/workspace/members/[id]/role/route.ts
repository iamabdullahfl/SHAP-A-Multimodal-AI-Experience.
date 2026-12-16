import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { appendAuditEvent } from "@/lib/server/audit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  if (!["owner", "admin"].includes(session.workspace.role.toLowerCase())) return NextResponse.json({ message: "Workspace administrator permission is required." }, { status: 403 });
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ message: "Invalid membership identifier." }, { status: 400 });
  let body: { role?: unknown };
  try { body = await request.json() as typeof body; } catch { return NextResponse.json({ message: "Provide valid JSON." }, { status: 400 }); }
  const role = typeof body.role === "string" ? body.role.toLowerCase() : "";
  if (!["admin", "member", "viewer"].includes(role)) return NextResponse.json({ message: "Role must be admin, member or viewer. Ownership cannot be transferred here." }, { status: 400 });
  try {
    const pool = await getSqlPool(); const tx = new sql.Transaction(pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const member = await new sql.Request(tx).input("membershipId", sql.UniqueIdentifier, id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
        .query<{ user_id: string; current_role: string }>(`SELECT m.user_id, COALESCE(r.name,N'member') AS current_role FROM shap.workspace_memberships m
          LEFT JOIN shap.membership_roles mr ON mr.membership_id = m.membership_id AND (mr.expires_at IS NULL OR mr.expires_at > SYSUTCDATETIME())
          LEFT JOIN shap.roles r ON r.role_id = mr.role_id
          WHERE m.membership_id = @membershipId AND m.workspace_id = @workspaceId AND m.status = 'active';`);
      const row = member.recordset[0];
      if (!row) { await tx.rollback(); return NextResponse.json({ message: "Active membership was not found." }, { status: 404 }); }
      if (row.current_role === "owner") { await tx.rollback(); return NextResponse.json({ message: "The workspace owner cannot be demoted through this endpoint." }, { status: 409 }); }
      if (session.workspace.role.toLowerCase() === "admin" && role === "admin") { await tx.rollback(); return NextResponse.json({ message: "Admins cannot grant admin privileges." }, { status: 403 }); }
      const roleResult = await new sql.Request(tx).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id).input("role", sql.NVarChar(100), role)
        .query<{ role_id: string }>(`SELECT TOP (1) role_id FROM shap.roles WHERE workspace_id = @workspaceId AND name = @role;`);
      let roleId = roleResult.recordset[0]?.role_id;
      if (!roleId) {
        roleId = (await new sql.Request(tx).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id).input("role", sql.NVarChar(100), role)
          .query<{ role_id: string }>(`INSERT INTO shap.roles (workspace_id, name, description, is_system)
            VALUES (@workspaceId, @role, 'Workspace role.', FALSE) RETURNING role_id;`)).recordset[0].role_id;
      }
      await new sql.Request(tx).input("membershipId", sql.UniqueIdentifier, id).input("roleId", sql.UniqueIdentifier, roleId).input("userId", sql.UniqueIdentifier, session.user.user_id)
        .query(`DELETE FROM shap.membership_roles AS mr USING shap.roles AS r
          WHERE r.role_id = mr.role_id AND mr.membership_id = @membershipId AND r.name <> 'owner';
          INSERT INTO shap.membership_roles (membership_id, role_id, granted_by_user_id)
          VALUES (@membershipId, @roleId, @userId);`);
      await tx.commit();
    } catch (error) { await tx.rollback().catch(() => undefined); throw error; }
    await appendAuditEvent({ workspaceId: session.workspace.workspace_id, actorUserId: session.user.user_id, eventType: "workspace.member_role_changed", details: { membership_id: id, role } }).catch(() => undefined);
    return NextResponse.json({ success: true, membership_id: id, role });
  } catch { return NextResponse.json({ message: "Member role could not be updated." }, { status: 503 }); }
}
