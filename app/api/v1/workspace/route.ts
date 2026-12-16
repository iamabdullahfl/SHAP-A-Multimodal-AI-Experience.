import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { appendAuditEvent } from "@/lib/server/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (message: string, code: string, status = 400) => NextResponse.json({ message, code }, { status, headers: { "Cache-Control": "no-store" } });
const canManage = (role: string) => ["owner", "admin"].includes(role.toLowerCase());

export async function GET() {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in to view workspace settings.", "UNAUTHENTICATED", 401);
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`SELECT w.workspace_id, w.name, w.slug, w.status, w.created_at,
          COALESCE(ws.require_approval, CAST(1 AS bit)) AS require_approval,
          ws.retention_days, ws.monthly_budget_usd, ws.default_model_id
        FROM shap.workspaces w LEFT JOIN shap.workspace_settings ws ON ws.workspace_id = w.workspace_id
        WHERE w.workspace_id = @workspaceId AND w.status = 'active';`);
    if (!result.recordset[0]) return fail("Workspace was not found.", "WORKSPACE_NOT_FOUND", 404);
    return NextResponse.json(result.recordset[0], { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Workspace settings could not be loaded. Redeploy to apply the automatic PostgreSQL migrations and verify database connectivity.", "WORKSPACE_UNAVAILABLE", 503);
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in before changing workspace settings.", "UNAUTHENTICATED", 401);
  if (!canManage(session.workspace.role)) return fail("Only workspace owners and admins can change these settings.", "FORBIDDEN", 403);
  let body: { name?: unknown; slug?: unknown; require_approval?: unknown };
  try { body = await request.json() as typeof body; } catch { return fail("Provide valid JSON.", "INVALID_JSON"); }
  const name = typeof body.name === "string" ? body.name.trim() : undefined;
  const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : undefined;
  if (name !== undefined && (!name || name.length > 200)) return fail("Workspace name must contain 1–200 characters.", "INVALID_NAME");
  if (slug !== undefined && !/^[a-z0-9](?:[a-z0-9-]{1,98}[a-z0-9])?$/.test(slug)) return fail("Workspace slug must use 3–100 lowercase letters, numbers or hyphens.", "INVALID_SLUG");
  if (body.require_approval !== undefined && typeof body.require_approval !== "boolean") return fail("require_approval must be a boolean.", "INVALID_APPROVAL_SETTING");
  try {
    const pool = await getSqlPool();
    await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("name", sql.NVarChar(200), name ?? null)
      .input("slug", sql.NVarChar(100), slug ?? null)
      .input("requireApproval", sql.Bit, typeof body.require_approval === "boolean" ? body.require_approval : null)
      .query(`UPDATE shap.workspaces SET name = COALESCE(@name, name), slug = COALESCE(@slug, slug)
        WHERE workspace_id = @workspaceId;
        UPDATE shap.workspace_settings SET require_approval = COALESCE(@requireApproval, require_approval), updated_at = SYSUTCDATETIME()
        WHERE workspace_id = @workspaceId;`);
    await appendAuditEvent({ workspaceId: session.workspace.workspace_id, actorUserId: session.user.user_id, eventType: "workspace.settings_updated", details: { name_changed: name !== undefined, slug_changed: slug !== undefined, approval_setting_changed: typeof body.require_approval === "boolean" } }).catch(() => undefined);
    return NextResponse.json({ success: true, name, slug, require_approval: body.require_approval }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const duplicate = error instanceof Error && /UQ_workspaces_slug|duplicate key/i.test(error.message);
    return fail(duplicate ? "That workspace slug is already in use." : "Workspace settings could not be saved.", duplicate ? "SLUG_EXISTS" : "WORKSPACE_UPDATE_FAILED", duplicate ? 409 : 503);
  }
}
