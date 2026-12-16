import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getSqlPool, sql } from "@/lib/server/db";
import { privateAssetUrl, putPrivateObject } from "@/lib/server/storage";
import type { GeneratedImage } from "@/lib/server/providers/image";

function extensionFor(mimeType: string) {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  return "png";
}

export async function persistGeneratedImage(input: {
  workspaceId: string;
  userId: string;
  jobId: string;
  attemptId: string;
  ordinal: number;
  image: GeneratedImage;
  prompt: string;
  model: string;
  operation: "generate" | "edit";
  parentAssetId?: string;
  stepId?: string;
  toolCallId?: string;
}) {
  const pool = await getSqlPool();
  const assetId = randomUUID();
  const extension = extensionFor(input.image.mimeType);
  const objectKey = `${input.workspaceId}/generated/${assetId}.${extension}`;
  const digest = createHash("sha256").update(input.image.bytes).digest("hex");
  const metadata = JSON.stringify({
    generated: true,
    prompt: input.prompt,
    provider: "cloudflare-workers-ai",
    model: input.model,
    operation: input.operation,
    job_id: input.jobId,
    ordinal: input.ordinal,
    revised_prompt: input.image.revisedPrompt || null,
  });

  await putPrivateObject(objectKey, input.image.bytes, input.image.mimeType);
  try {
    await pool.request()
      .input("assetId", sql.UniqueIdentifier, assetId)
      .input("workspaceId", sql.UniqueIdentifier, input.workspaceId)
      .input("userId", sql.UniqueIdentifier, input.userId)
      .input("objectKey", sql.NVarChar(1000), objectKey)
      .input("mimeType", sql.VarChar(255), input.image.mimeType)
      .input("byteSize", sql.BigInt, input.image.bytes.length)
      .input("digest", sql.Char(64), digest)
      .input("metadata", sql.NVarChar(sql.MAX), metadata)
      .input("jobId", sql.UniqueIdentifier, input.jobId)
      .input("attemptId", sql.UniqueIdentifier, input.attemptId)
      .input("variationId", sql.UniqueIdentifier, randomUUID())
      .input("ordinal", sql.Int, input.ordinal)
      .query(`INSERT INTO shap.assets (asset_id, workspace_id, uploaded_by_user_id, storage_key, mime_type, byte_size, sha256, metadata, status)
        VALUES (@assetId, @workspaceId, @userId, @objectKey, @mimeType, @byteSize, @digest, @metadata, 'ready');
        INSERT INTO shap.media_variations (variation_id, job_id, media_attempt_id, asset_id, ordinal, status)
        VALUES (@variationId, @jobId, @attemptId, @assetId, @ordinal, 'ready');`);

    if (input.parentAssetId) {
      await pool.request()
        .input("childAssetId", sql.UniqueIdentifier, assetId)
        .input("parentAssetId", sql.UniqueIdentifier, input.parentAssetId)
        .input("jobId", sql.UniqueIdentifier, input.jobId)
        .input("transform", sql.NVarChar(sql.MAX), JSON.stringify({ operation: "image_edit", provider: "cloudflare-workers-ai" }))
        .query(`INSERT INTO shap.asset_derivations (child_asset_id, parent_asset_id, job_id, operation, transform)
          VALUES (@childAssetId, @parentAssetId, @jobId, 'image_edit', @transform);`);
    }

    if (input.stepId) {
      await pool.request()
        .input("artifactId", sql.UniqueIdentifier, randomUUID())
        .input("workspaceId", sql.UniqueIdentifier, input.workspaceId)
        .input("stepId", sql.UniqueIdentifier, input.stepId)
        .input("toolCallId", sql.UniqueIdentifier, input.toolCallId || null)
        .input("assetId", sql.UniqueIdentifier, assetId)
        .input("title", sql.NVarChar(500), `Generated image ${input.ordinal}`)
        .query(`INSERT INTO shap.artifacts (artifact_id, workspace_id, step_id, tool_call_id, asset_id, kind, title)
          VALUES (@artifactId, @workspaceId, @stepId, @toolCallId, @assetId, 'sandbox_result', @title);`);
    }
  } catch (error) {
    const { deletePrivateObject } = await import("@/lib/server/storage");
    await deletePrivateObject(objectKey).catch(() => undefined);
    throw error;
  }

  return {
    asset_id: assetId,
    mime_type: input.image.mimeType,
    byte_size: input.image.bytes.length,
    download_url: privateAssetUrl(assetId, true),
  };
}
