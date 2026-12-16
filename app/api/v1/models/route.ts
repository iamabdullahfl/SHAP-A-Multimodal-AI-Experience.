import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool } from "@/lib/server/db";
import { logDatabaseError } from "@/lib/server/db-diagnostics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ message: "Sign in to view available models.", code: "UNAUTHENTICATED" }, { status: 401 });
    const pool = await getSqlPool();
    const result = await pool.request().query(`
      SELECT m.model_id, m.model_key, m.display_name, m.modality, m.context_window,
             m.is_active, m.capabilities, p.name AS provider_name, p.code AS provider_code
      FROM shap.models m
      INNER JOIN shap.model_providers p ON p.provider_id = m.provider_id
      WHERE m.is_active = TRUE AND p.status = 'active'
      ORDER BY p.name, m.display_name;`);
    const items = result.recordset.map((row) => ({
      ...row,
      is_active: Boolean(row.is_active),
      capabilities: typeof row.capabilities === "string" ? (() => { try { return JSON.parse(row.capabilities); } catch { return {}; } })() : {},
    }));
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logDatabaseError("GET /api/v1/models", error);
    return NextResponse.json({ message: "The model catalog is unavailable. Check the Neon PostgreSQL connection and migrations.", code: "MODEL_CATALOG_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
