import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { appendAuditEvent } from "@/lib/server/audit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (message: string, status = 400) => NextResponse.json({ message }, { status, headers: { "Cache-Control": "no-store" } });
export async function GET() {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in first.", 401);
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("userId", sql.UniqueIdentifier, session.user.user_id)
      .query(`SELECT w.workspace_id, w.name, w.slug, COALESCE(r.name, N'member') AS role,
          CASE WHEN w.workspace_id = (SELECT TOP (1) active_workspace_id FROM shap.sessions WHERE user_id = @userId AND revoked_at IS NULL AND expires_at > SYSUTCDATETIME() ORDER BY issued_at DESC) THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END AS is_current
        FROM shap.workspace_memberships m INNER JOIN shap.workspaces w ON w.workspace_id = m.workspace_id
        LEFT JOIN shap.membership_roles mr ON mr.membership_id = m.membership_id AND (mr.expires_at IS NULL OR mr.expires_at > SYSUTCDATETIME())
        LEFT JOIN shap.roles r ON r.role_id = mr.role_id
        WHERE m.user_id = @userId AND m.status = 'active' AND w.status = 'active'
        ORDER BY w.name;`);
    return NextResponse.json({ items: result.recordset }, { headers: { "Cache-Control": "no-store" } });
  } catch { return fail("Workspaces could not be loaded.", 503); }
}
export async function POST(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in first.", 401);
  let body: { name?: unknown };
  try { body = await request.json() as typeof body; } catch { return fail("Provide valid JSON."); }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 200) return fail("Workspace name must contain 1–200 characters.");
  const pool = await getSqlPool().catch(() => null);
  if (!pool) return fail("Neon PostgreSQL is unavailable.", 503);
  const workspaceId = randomUUID(); const membershipId = randomUUID(); const roleId = randomUUID();
  const slug = `${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 75) || "workspace"}-${randomUUID().slice(0, 8)}`;
  const tx = new sql.Transaction(pool);
  try {
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    await new sql.Request(tx).input("workspaceId", sql.UniqueIdentifier, workspaceId).input("userId", sql.UniqueIdentifier, session.user.user_id).input("name", sql.NVarChar(200), name).input("slug", sql.NVarChar(100), slug)
      .query("INSERT INTO shap.workspaces (workspace_id, owner_user_id, name, slug) VALUES (@workspaceId, @userId, @name, @slug);");
    await new sql.Request(tx).input("membershipId", sql.UniqueIdentifier, membershipId).input("workspaceId", sql.UniqueIdentifier, workspaceId).input("userId", sql.UniqueIdentifier, session.user.user_id)
      .query("INSERT INTO shap.workspace_memberships (membership_id, workspace_id, user_id, status, joined_at) VALUES (@membershipId, @workspaceId, @userId, 'active', SYSUTCDATETIME());");
    await new sql.Request(tx).input("roleId", sql.UniqueIdentifier, roleId).input("workspaceId", sql.UniqueIdentifier, workspaceId)
      .query("INSERT INTO shap.roles (role_id, workspace_id, name, description, is_system) VALUES (@roleId, @workspaceId, N'owner', N'Workspace owner.', 1);");
    await new sql.Request(tx).input("membershipId", sql.UniqueIdentifier, membershipId).input("roleId", sql.UniqueIdentifier, roleId).input("userId", sql.UniqueIdentifier, session.user.user_id)
      .query("INSERT INTO shap.membership_roles (membership_id, role_id, granted_by_user_id) VALUES (@membershipId, @roleId, @userId);");
    await new sql.Request(tx).input("workspaceId", sql.UniqueIdentifier, workspaceId).query("INSERT INTO shap.workspace_settings (workspace_id) VALUES (@workspaceId);");
    await tx.commit();
    await appendAuditEvent({ workspaceId, actorUserId: session.user.user_id, eventType: "workspace.created", details: { name } }).catch(() => undefined);
    return NextResponse.json({ workspace_id: workspaceId, name, slug, role: "owner" }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    await tx.rollback().catch(() => undefined);
    return fail("Workspace could not be created.", 503);
  }
}
