import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { privateAssetUrl } from "@/lib/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(message: string, code: string, status: number) {
  return NextResponse.json({ message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in to view media jobs.", "UNAUTHENTICATED", 401);
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("Media job identifier is invalid.", "INVALID_JOB_ID", 400);
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("jobId", sql.UniqueIdentifier, id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query<{ job_id: string; prompt: string; status: string; operation: string; requested_at: Date; error: string | null }>(`SELECT TOP (1) j.job_id, j.prompt, j.status, j.operation, j.requested_at, a.error
        FROM shap.media_jobs j OUTER APPLY (SELECT TOP (1) error FROM shap.media_job_attempts WHERE job_id = j.job_id ORDER BY attempt_no DESC) a
        WHERE j.job_id = @jobId AND j.workspace_id = @workspaceId;`);
    const job = result.recordset[0];
    if (!job) return fail("Media job was not found.", "JOB_NOT_FOUND", 404);
    const variations = await pool.request().input("jobId", sql.UniqueIdentifier, id)
      .query<{ asset_id: string; storage_key: string; mime_type: string; byte_size: number }>(`SELECT a.asset_id, a.storage_key, a.mime_type, a.byte_size
        FROM shap.media_variations v INNER JOIN shap.assets a ON a.asset_id = v.asset_id
        WHERE v.job_id = @jobId AND v.status = 'ready' AND a.status = 'ready' ORDER BY v.ordinal;`);
    const outputs = await Promise.all(variations.recordset.map(async (item) => ({ asset_id: item.asset_id, mime_type: item.mime_type, byte_size: Number(item.byte_size), download_url: privateAssetUrl(item.asset_id, true) })));
    let error = null;
    try { error = job.error ? JSON.parse(job.error) : null; } catch { error = { message: "The media job failed." }; }
    return NextResponse.json({ ...job, error, progress: job.status === "succeeded" ? 100 : job.status === "running" ? 50 : job.status === "queued" ? 0 : 100, outputs, output_url: outputs[0]?.download_url }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Media job status could not be loaded.", "MEDIA_JOB_UNAVAILABLE", 503);
  }
}

export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in to cancel media jobs.", "UNAUTHENTICATED", 401);
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("Media job identifier is invalid.", "INVALID_JOB_ID", 400);
  try {
    const pool = await getSqlPool();
    const result = await pool.request().input("jobId", sql.UniqueIdentifier, id).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`UPDATE shap.media_jobs SET status = 'cancelled' WHERE job_id = @jobId AND workspace_id = @workspaceId AND status IN ('queued','running');
        SELECT @@ROWCOUNT AS affected;`);
    if (!result.recordset[0]?.affected) return fail("This media job cannot be cancelled because it is not queued or running.", "MEDIA_JOB_NOT_CANCELLABLE", 409);
    await pool.request().input("jobId", sql.UniqueIdentifier, id)
      .query("UPDATE shap.media_job_attempts SET status = 'cancelled', finished_at = SYSUTCDATETIME() WHERE job_id = @jobId AND status IN ('queued','running');");
    return NextResponse.json({ job_id: id, status: "cancelled" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Media job could not be cancelled.", "MEDIA_JOB_CANCEL_FAILED", 503);
  }
}
