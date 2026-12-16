import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in first." }, { status: 401 });
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`SELECT
        CAST((SELECT COUNT_BIG(*) FROM shap.model_requests WHERE workspace_id = @workspaceId AND requested_at >= DATEADD(day,-30,SYSUTCDATETIME())) AS BIGINT) AS request_count,
        CAST((SELECT COALESCE(SUM(COALESCE(u.input_tokens,0) + COALESCE(u.output_tokens,0)),0) FROM shap.model_requests r LEFT JOIN shap.model_usage u ON u.request_id = r.request_id WHERE r.workspace_id = @workspaceId AND r.requested_at >= DATEADD(day,-30,SYSUTCDATETIME())) AS BIGINT) AS total_tokens,
        CAST((SELECT COUNT_BIG(*) FROM shap.media_jobs WHERE workspace_id = @workspaceId AND requested_at >= DATEADD(day,-30,SYSUTCDATETIME())) AS BIGINT) AS media_jobs,
        CAST((SELECT COALESCE(SUM(u.cost_usd),0) FROM shap.model_requests r INNER JOIN shap.model_usage u ON u.request_id = r.request_id WHERE r.workspace_id = @workspaceId AND r.requested_at >= DATEADD(day,-30,SYSUTCDATETIME())) AS DECIMAL(18,6)) AS estimated_cost_usd;`);
    const row = result.recordset[0] || {};
    return NextResponse.json({ request_count: Number(row.request_count || 0), total_tokens: Number(row.total_tokens || 0), media_jobs: Number(row.media_jobs || 0), estimated_cost_usd: Number(row.estimated_cost_usd || 0), currency: "USD", period_days: 30, source: "Neon PostgreSQL recorded provider usage; only usage rows returned by providers are included." }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ message: "Usage data is unavailable. Verify the baseline PostgreSQL schema and connectivity." }, { status: 503 }); }
}
