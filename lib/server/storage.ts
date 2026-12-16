import "server-only";
import { del, get, put } from "@vercel/blob";
import { serverEnv } from "@/lib/server/env";

/**
 * Private Vercel Blob adapter.
 * On Vercel, private Blob uses project-scoped OIDC automatically when the
 * project is connected to a private Blob store. BLOB_READ_WRITE_TOKEN is an
 * optional local-development fallback obtained with `vercel env pull`.
 */
export function storageConfigured() {
  return Boolean(serverEnv.storage.blobToken || process.env.VERCEL === "1");
}

export async function putPrivateObject(key: string, bytes: Uint8Array, contentType: string) {
  if (!storageConfigured()) {
    throw new Error("Private Vercel Blob is not configured. Connect a private Blob store to this Vercel project, or set BLOB_READ_WRITE_TOKEN for local development.");
  }
  // Create an ArrayBuffer-backed view so the Blob body is accepted by the SDK's
  // Web Blob upload contract without exposing a Node Buffer to client code.
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const body = new Blob([copy], { type: contentType });
  return put(key, body, {
    access: "private",
    contentType,
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
  });
}

export async function getPrivateObject(key: string) {
  if (!storageConfigured()) {
    throw new Error("Private Vercel Blob is not configured. Connect a private Blob store to this Vercel project.");
  }
  const result = await get(key, { access: "private" });
  if (!result || result.statusCode !== 200 || !result.stream) throw new Error("The requested private asset was not found.");
  const reader = result.stream.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > 25 * 1024 * 1024) {
        await reader.cancel().catch(() => undefined);
        throw new Error("The stored object exceeds SHAP's 25 MB server-processing limit.");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return {
    bytes: Buffer.concat(chunks, totalBytes),
    contentType: result.blob.contentType || "application/octet-stream",
  };
}

export async function deletePrivateObject(key: string) {
  if (!storageConfigured()) throw new Error("Private Vercel Blob is not configured.");
  await del(key);
}

export function privateAssetUrl(assetId: string, inline = true) {
  return `/api/v1/assets/${encodeURIComponent(assetId)}/download${inline ? "?inline=1" : ""}`;
}
