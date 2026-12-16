import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { serverEnv, imageConfigured } from "@/lib/server/env";
import { editImages, generateImages, ImageProviderError } from "@/lib/server/providers/image";
import { ensureImageModelRegistered } from "@/lib/server/providers/catalog";
import { getPrivateObject, privateAssetUrl, storageConfigured } from "@/lib/server/storage";
import { persistGeneratedImage } from "@/lib/server/media/persist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_PROMPT_CHARS = 4000;
const MAX_REFERENCE_IMAGES = 4;

function error(message: string, code: string, status: number) {
  return NextResponse.json({ message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

function parseSize(value: unknown) {
  const raw = typeof value === "string" ? value : "1024 × 1024";
  const match = raw.match(/(\d{3,4})\s*[×x]\s*(\d{3,4})/i);
  const width = match ? Number(match[1]) : 1024;
  const height = match ? Number(match[2]) : 1024;
  if (width < 256 || width > 1920 || height < 256 || height > 1920 || width * height > 4_000_000) {
    throw new Error("Choose an output size between 256 and 1920 pixels per side, up to 4 megapixels.");
  }
  return { width, height };
}

async function setJobFailed(jobId: string, attemptId: string, message: string) {
  const pool = await getSqlPool();
  await pool.request()
    .input("jobId", sql.UniqueIdentifier, jobId)
    .input("attemptId", sql.UniqueIdentifier, attemptId)
    .input("error", sql.NVarChar(sql.MAX), JSON.stringify({ message }))
    .query(`UPDATE shap.media_job_attempts SET status = 'failed', error = @error, finished_at = SYSUTCDATETIME() WHERE media_attempt_id = @attemptId;
      UPDATE shap.media_jobs SET status = 'failed' WHERE job_id = @jobId AND status <> 'cancelled';`);
}

export async function POST(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return error("Sign in before creating media.", "UNAUTHENTICATED", 401);
  let body: {
    modality?: unknown; operation?: unknown; model?: unknown; prompt?: unknown; size?: unknown; count?: unknown; input_asset_ids?: unknown;
  };
  try { body = await request.json(); } catch { return error("Provide a valid JSON request.", "INVALID_JSON", 400); }

  if (typeof body.modality !== "string" || body.modality.toLowerCase() !== "image") {
    return error("This endpoint currently executes image generation and editing. Audio has separate endpoints; video and 3D require their own configured provider integrations.", "MODALITY_NOT_IMPLEMENTED", 501);
  }
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > MAX_PROMPT_CHARS) return error(`Image prompts must contain 1–${MAX_PROMPT_CHARS} characters.`, "INVALID_PROMPT", 400);
  if (!imageConfigured()) return error("Image generation is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Project Settings → Environment Variables, then redeploy.", "IMAGE_PROVIDER_NOT_CONFIGURED", 503);
  if (!storageConfigured()) return error("Private asset storage is not configured. Connect a private Vercel Blob store before generating images.", "STORAGE_NOT_CONFIGURED", 503);

  let dimensions: { width: number; height: number };
  try { dimensions = parseSize(body.size); } catch (cause) { return error(cause instanceof Error ? cause.message : "Invalid image dimensions.", "INVALID_IMAGE_SIZE", 400); }
  const count = Number.isInteger(Number(body.count)) ? Math.max(1, Math.min(4, Number(body.count))) : 1;
  const operation = body.operation === "image_edit" ? "edit" : "generate";
  const submittedIds = Array.isArray(body.input_asset_ids) ? body.input_asset_ids : [];
  if (submittedIds.length > MAX_REFERENCE_IMAGES || submittedIds.some((id) => typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id))) {
    return error(`Use up to ${MAX_REFERENCE_IMAGES} valid reference image identifiers.`, "INVALID_REFERENCE_ASSETS", 400);
  }
  const inputIds = submittedIds as string[];
  if (operation === "edit" && inputIds.length === 0) return error("Image editing requires at least one uploaded reference image.", "REFERENCE_IMAGE_REQUIRED", 400);

  const pool = await getSqlPool().catch(() => null);
  if (!pool) return error("The database is unavailable. Check the DATABASE_URL variables and remote database connectivity.", "DATABASE_UNAVAILABLE", 503);
  let model: { model_id: string; model_key: string };
  try { model = await ensureImageModelRegistered(); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "The image model could not be registered.", "IMAGE_MODEL_REGISTRATION_FAILED", 503); }

  const references: Array<{ assetId: string; bytes: Uint8Array; mimeType: string; filename: string }> = [];
  if (inputIds.length) {
    const refRequest = pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id);
    inputIds.forEach((id, index) => refRequest.input(`asset${index}`, sql.UniqueIdentifier, id));
    const result = await refRequest.query<{ asset_id: string; storage_key: string; mime_type: string; metadata: string | null }>(`SELECT asset_id, storage_key, mime_type, metadata FROM shap.assets
      WHERE workspace_id = @workspaceId AND status = 'ready' AND asset_id IN (${inputIds.map((_, index) => `@asset${index}`).join(",")});`);
    if (result.recordset.length !== inputIds.length) return error("One or more reference images are missing or belong to another workspace.", "REFERENCE_ASSET_NOT_FOUND", 404);
    for (const row of result.recordset) {
      if (!["image/png", "image/jpeg", "image/webp"].includes(row.mime_type)) return error("Reference images must be PNG, JPEG or WebP.", "INVALID_REFERENCE_TYPE", 415);
      const stored = await getPrivateObject(row.storage_key);
      if (stored.bytes.byteLength > 5 * 1024 * 1024) return error("Each reference image must be 5 MB or smaller.", "REFERENCE_TOO_LARGE", 413);
      const resized = await sharp(Buffer.from(stored.bytes)).resize({ width: 511, height: 511, fit: "inside", withoutEnlargement: true }).png().toBuffer();
      let filename = `${row.asset_id}.png`;
      try { const metadata = JSON.parse(row.metadata || "{}"); if (typeof metadata.original_name === "string") filename = metadata.original_name; } catch { /* metadata is optional */ }
      references.push({ assetId: row.asset_id, bytes: resized, mimeType: "image/png", filename });
    }
  }

  const jobId = randomUUID();
  const attemptId = randomUUID();
  const parameters = JSON.stringify({ width: dimensions.width, height: dimensions.height, count, operation, input_asset_ids: inputIds, provider: "cloudflare-workers-ai", model: serverEnv.image.model });
  const sqlOperation = operation === "edit" ? "inpaint" : "generate";
  try {
    await pool.request()
      .input("jobId", sql.UniqueIdentifier, jobId)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("modelId", sql.UniqueIdentifier, model.model_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .input("prompt", sql.NVarChar(sql.MAX), prompt)
      .input("parameters", sql.NVarChar(sql.MAX), parameters)
      .input("operation", sql.VarChar(20), sqlOperation)
      .input("attemptId", sql.UniqueIdentifier, attemptId)
      .query(`INSERT INTO shap.media_jobs (job_id, workspace_id, model_id, requested_by_user_id, operation, prompt, parameters, status)
        VALUES (@jobId, @workspaceId, @modelId, @userId, @operation, @prompt, @parameters, 'running');
        INSERT INTO shap.media_job_attempts (media_attempt_id, job_id, attempt_no, status, started_at)
        VALUES (@attemptId, @jobId, 1, 'running', SYSUTCDATETIME());`);
  } catch {
    return error("The image job could not be recorded. Apply the database schema and migrations.", "MEDIA_JOB_CREATE_FAILED", 503);
  }
  for (let index = 0; index < references.length; index += 1) {
    await pool.request().input("jobId", sql.UniqueIdentifier, jobId).input("assetId", sql.UniqueIdentifier, references[index].assetId).input("ordinal", sql.Int, index)
      .query("INSERT INTO shap.media_job_inputs (job_id, asset_id, purpose, ordinal) VALUES (@jobId, @assetId, 'reference', @ordinal);");
  }

  try {
    const outputs = operation === "edit"
      ? await editImages({ prompt, references, count, width: dimensions.width, height: dimensions.height, signal: AbortSignal.timeout(serverEnv.image.timeoutMs) })
      : await generateImages({ prompt, width: dimensions.width, height: dimensions.height, count, signal: AbortSignal.timeout(serverEnv.image.timeoutMs) });
    if (outputs.length > count) outputs.length = count;
    const saved = await Promise.all(outputs.map((image, index) => persistGeneratedImage({
      workspaceId: session.workspace.workspace_id,
      userId: session.user.user_id,
      jobId,
      attemptId,
      ordinal: index + 1,
      image,
      prompt,
      model: serverEnv.image.model,
      operation,
      parentAssetId: operation === "edit" ? references[0]?.assetId : undefined,
    })));
    await pool.request().input("jobId", sql.UniqueIdentifier, jobId).input("attemptId", sql.UniqueIdentifier, attemptId)
      .query(`UPDATE shap.media_job_attempts SET status = 'succeeded', finished_at = SYSUTCDATETIME() WHERE media_attempt_id = @attemptId;
        UPDATE shap.media_jobs SET status = 'succeeded' WHERE job_id = @jobId;`);
    return NextResponse.json({ job_id: jobId, status: "succeeded", message: `${saved.length} image${saved.length === 1 ? " was" : "s were"} generated and saved to your private Library.`, progress: 100, output_url: saved[0]?.download_url, outputs: saved }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    const message = cause instanceof ImageProviderError ? cause.message : "The image request failed while communicating with the provider or saving its result.";
    await setJobFailed(jobId, attemptId, message).catch(() => undefined);
    const status = cause instanceof ImageProviderError ? cause.status : 502;
    return error(message, "IMAGE_GENERATION_FAILED", status >= 400 && status < 600 ? status : 502);
  }
}

export async function GET(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return error("Sign in to view media jobs.", "UNAUTHENTICATED", 401);
  const jobId = request.nextUrl.searchParams.get("id");
  const pool = await getSqlPool().catch(() => null);
  if (!pool) return error("The database is unavailable.", "DATABASE_UNAVAILABLE", 503);
  if (!jobId) {
    const list = await pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`SELECT TOP (50) job_id, prompt, operation, status, requested_at FROM shap.media_jobs WHERE workspace_id = @workspaceId ORDER BY requested_at DESC;`);
    return NextResponse.json({ items: list.recordset }, { headers: { "Cache-Control": "no-store" } });
  }
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return error("Media job identifier is invalid.", "INVALID_JOB_ID", 400);
  const result = await pool.request().input("jobId", sql.UniqueIdentifier, jobId).input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
    .query<{ job_id: string; prompt: string; status: string; operation: string }>(`SELECT TOP (1) job_id, prompt, status, operation FROM shap.media_jobs WHERE job_id = @jobId AND workspace_id = @workspaceId;`);
  const job = result.recordset[0];
  if (!job) return error("Media job not found.", "JOB_NOT_FOUND", 404);
  const variations = await pool.request().input("jobId", sql.UniqueIdentifier, jobId)
    .query<{ asset_id: string; storage_key: string; mime_type: string; byte_size: number }>(`SELECT a.asset_id, a.storage_key, a.mime_type, a.byte_size FROM shap.media_variations v INNER JOIN shap.assets a ON a.asset_id = v.asset_id WHERE v.job_id = @jobId AND v.status = 'ready' ORDER BY v.ordinal;`);
  const outputs = await Promise.all(variations.recordset.map(async (item) => ({ asset_id: item.asset_id, mime_type: item.mime_type, byte_size: Number(item.byte_size), download_url: privateAssetUrl(item.asset_id, true) })));
  return NextResponse.json({ ...job, progress: job.status === "succeeded" ? 100 : job.status === "running" ? 50 : 0, outputs, output_url: outputs[0]?.download_url }, { headers: { "Cache-Control": "no-store" } });
}
