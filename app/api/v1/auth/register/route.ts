import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getSqlPool, sql } from "@/lib/server/db";
import { hashPassword, issueSession } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message: string, status: number, code: string) {
  return NextResponse.json({ message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  let body: { full_name?: unknown; email?: unknown; password?: unknown };
  try { body = await request.json(); } catch { return jsonError("Provide a valid JSON request.", 400, "INVALID_JSON"); }
  const name = typeof body.full_name === "string" ? body.full_name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (name.length < 2 || name.length > 200) return jsonError("Enter a name between 2 and 200 characters.", 400, "INVALID_NAME");
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonError("Enter a valid email address.", 400, "INVALID_EMAIL");
  if (password.length < 10 || password.length > 256) return jsonError("Use a password between 10 and 256 characters.", 400, "INVALID_PASSWORD");

  let transaction: InstanceType<typeof sql.Transaction> | undefined;
  try {
    const passwordHash = await hashPassword(password);
    const pool = await getSqlPool();
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const userId = randomUUID();
    const identityId = randomUUID();
    const workspaceId = randomUUID();
    const membershipId = randomUUID();
    const roleId = randomUUID();
    const workspaceSlug = `shap-${randomUUID().slice(0, 8)}`;
    const workspaceLabel = `${name.split(/\s+/)[0]}'s workspace`;

    await new sql.Request(transaction)
      .input("userId", sql.UniqueIdentifier, userId)
      .input("email", sql.NVarChar(320), email)
      .input("name", sql.NVarChar(200), name)
      .query("INSERT INTO shap.users (user_id, email, display_name) VALUES (@userId, @email, @name);");

    await new sql.Request(transaction)
      .input("identityId", sql.UniqueIdentifier, identityId)
      .input("userId", sql.UniqueIdentifier, userId)
      .input("email", sql.NVarChar(320), email)
      .query("INSERT INTO shap.auth_identities (identity_id, user_id, provider, provider_subject, email_verified) VALUES (@identityId, @userId, 'password', @email, FALSE);");

    await new sql.Request(transaction)
      .input("userId", sql.UniqueIdentifier, userId)
      .input("passwordHash", sql.VarChar(255), passwordHash)
      .query("INSERT INTO shap.auth_credentials (user_id, password_hash) VALUES (@userId, @passwordHash);");

    await new sql.Request(transaction)
      .input("workspaceId", sql.UniqueIdentifier, workspaceId)
      .input("userId", sql.UniqueIdentifier, userId)
      .input("slug", sql.NVarChar(100), workspaceSlug)
      .input("workspaceName", sql.NVarChar(200), workspaceLabel)
      .query("INSERT INTO shap.workspaces (workspace_id, owner_user_id, slug, name) VALUES (@workspaceId, @userId, @slug, @workspaceName);");

    await new sql.Request(transaction)
      .input("membershipId", sql.UniqueIdentifier, membershipId)
      .input("workspaceId", sql.UniqueIdentifier, workspaceId)
      .input("userId", sql.UniqueIdentifier, userId)
      .query("INSERT INTO shap.workspace_memberships (membership_id, workspace_id, user_id, status, joined_at) VALUES (@membershipId, @workspaceId, @userId, 'active', SYSUTCDATETIME());");

    await new sql.Request(transaction)
      .input("roleId", sql.UniqueIdentifier, roleId)
      .input("workspaceId", sql.UniqueIdentifier, workspaceId)
      .query("INSERT INTO shap.roles (role_id, workspace_id, name, description, is_system) VALUES (@roleId, @workspaceId, 'owner', 'Workspace owner with full administrative control.', TRUE);");

    await new sql.Request(transaction)
      .input("membershipId", sql.UniqueIdentifier, membershipId)
      .input("roleId", sql.UniqueIdentifier, roleId)
      .input("userId", sql.UniqueIdentifier, userId)
      .query("INSERT INTO shap.membership_roles (membership_id, role_id, granted_by_user_id) VALUES (@membershipId, @roleId, @userId);");

    await new sql.Request(transaction)
      .input("workspaceId", sql.UniqueIdentifier, workspaceId)
      .query("INSERT INTO shap.workspace_settings (workspace_id) VALUES (@workspaceId);");

    await transaction.commit();
    await issueSession(userId, identityId, workspaceId);
    return NextResponse.json({ authenticated: true, email_verification_required: false, user: { user_id: userId, email, display_name: name }, workspace: { workspace_id: workspaceId, name: workspaceLabel, slug: workspaceSlug }, message: "Your SHAP account and workspace have been created." }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (transaction) { try { await transaction.rollback(); } catch { /* the transaction may already be closed */ } }
    const dbError = error as { number?: number; code?: string; constraint?: string; message?: string };
    // PostgreSQL reports unique violations with SQLSTATE 23505.
    if (dbError.code === "23505" || dbError.number === 2627 || dbError.number === 2601) return jsonError("An account with this email already exists.", 409, "EMAIL_ALREADY_EXISTS");
    console.error("[SHAP registration] Database operation failed.", {
      code: dbError.code,
      constraint: dbError.constraint,
      message: dbError.message,
    });
    return jsonError("Account creation is temporarily unavailable. Verify the database setup and try again.", 503, "REGISTRATION_UNAVAILABLE");
  }
}
