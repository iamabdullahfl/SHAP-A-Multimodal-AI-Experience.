import "server-only";
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getSqlPool, sql } from "@/lib/server/db";

function deriveScrypt(password: string, salt: Buffer, length: number) {
  return new Promise<Buffer>((resolve, reject) => {
    scryptCallback(password, salt, length, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}
const COOKIE_NAME = "shap_session";
const SESSION_DAYS = 14;

type SessionUser = { user_id: string; email: string; display_name: string };
type SessionWorkspace = { workspace_id: string; name: string; slug: string; role: string };

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const derived = await deriveScrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, encoded: string) {
  const [algorithm, saltHex, expectedHex] = encoded.split("$");
  if (algorithm !== "scrypt" || !saltHex || !expectedHex || !/^[a-f0-9]+$/i.test(saltHex) || !/^[a-f0-9]+$/i.test(expectedHex)) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(expectedHex, "hex");
  const actual = await deriveScrypt(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function setSessionCookie(token: string) {
  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.set(COOKIE_NAME, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}

export async function issueSession(userId: string, identityId: string, workspaceId: string) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const sessionId = randomUUID();
  const pool = await getSqlPool();
  await pool.request()
    .input("sessionId", sql.UniqueIdentifier, sessionId)
    .input("userId", sql.UniqueIdentifier, userId)
    .input("identityId", sql.UniqueIdentifier, identityId)
    .input("workspaceId", sql.UniqueIdentifier, workspaceId)
    .input("tokenHash", sql.VarChar(128), tokenHash)
    .query(`INSERT INTO shap.sessions (session_id, user_id, identity_id, active_workspace_id, token_hash, expires_at)
            VALUES (@sessionId, @userId, @identityId, @workspaceId, @tokenHash, DATEADD(day, ${SESSION_DAYS}, SYSUTCDATETIME()));`);
  await setSessionCookie(token);
  return sessionId;
}

export async function getCurrentSession(): Promise<{ user: SessionUser; workspace: SessionWorkspace } | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const pool = await getSqlPool();
  const result = await pool.request()
    .input("tokenHash", sql.VarChar(128), hashToken(token))
    .query<SessionUser & { workspace_id: string; workspace_name: string; workspace_slug: string; role_name: string }>(`
      SELECT TOP (1) u.user_id, u.email, u.display_name,
        w.workspace_id, w.name AS workspace_name, w.slug AS workspace_slug,
        COALESCE(r.name, N'member') AS role_name
      FROM shap.sessions s
      INNER JOIN shap.users u ON u.user_id = s.user_id
      INNER JOIN shap.workspaces w ON w.workspace_id = s.active_workspace_id
      INNER JOIN shap.workspace_memberships m ON m.workspace_id = w.workspace_id AND m.user_id = u.user_id AND m.status = 'active'
      LEFT JOIN shap.membership_roles mr ON mr.membership_id = m.membership_id AND (mr.expires_at IS NULL OR mr.expires_at > SYSUTCDATETIME())
      LEFT JOIN shap.roles r ON r.role_id = mr.role_id
      WHERE s.token_hash = @tokenHash
        AND s.revoked_at IS NULL
        AND s.expires_at > SYSUTCDATETIME()
        AND u.status = 'active'
        AND w.status = 'active'
      ORDER BY s.issued_at DESC;`);
  const row = result.recordset[0];
  if (!row) return null;
  return {
    user: { user_id: row.user_id, email: row.email, display_name: row.display_name },
    workspace: { workspace_id: row.workspace_id, name: row.workspace_name, slug: row.workspace_slug, role: row.role_name },
  };
}

export async function revokeCurrentSession() {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (token) {
    const pool = await getSqlPool();
    await pool.request().input("tokenHash", sql.VarChar(128), hashToken(token))
      .query("UPDATE shap.sessions SET revoked_at = SYSUTCDATETIME() WHERE token_hash = @tokenHash AND revoked_at IS NULL;");
  }
  await clearSessionCookie();
}

export type { SessionUser, SessionWorkspace };
