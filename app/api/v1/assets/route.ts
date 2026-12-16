import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { privateAssetUrl, putPrivateObject, storageConfigured } from "@/lib/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const allowedMime = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif",
  "application/pdf", "text/plain", "text/markdown", "text/csv",
  "audio/mpeg", "audio/wav", "audio/mp4", "audio/webm", "audio/ogg",
  "video/mp4", "video/webm", "video/quicktime",
]);

function verifyFileSignature(mime: string, bytes: Buffer) {
  if (mime === "image/png") return bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === "image/jpeg") return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/webp") return bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (mime === "image/gif") return bytes.toString("ascii", 0, 3) === "GIF";
  if (mime === "application/pdf") return bytes.toString("ascii", 0, 5) === "%PDF-";
  if (mime === "video/mp4" || mime === "audio/mp4" || mime === "video/quicktime") return bytes.length > 12 && bytes.toString("ascii", 4, 8) === "ftyp";
  if (mime === "audio/wav") return bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE";
  if (mime.startsWith("text/")) return !bytes.subarray(0, Math.min(bytes.length, 8192)).includes(0);
  if (mime === "audio/mpeg") return bytes.toString("ascii", 0, 3) === "ID3" || (bytes.length > 1 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (mime === "audio/webm" || mime === "video/webm") return bytes.length > 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (mime === "audio/ogg") return bytes.toString("ascii", 0, 4) === "OggS";
  return false;
}

export async function GET(request: NextRequest) {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ message: "Sign in to view assets.", code: "UNAUTHENTICATED" }, { status: 401 });
    const limitRaw = Number(request.nextUrl.searchParams.get("limit") || 100);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.floor(limitRaw))) : 100;
    const pool = await getSqlPool();
    const result = await pool.request()
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("limit", sql.Int, limit)
      .query<{ asset_id: string; storage_key: string; mime_type: string; byte_size: number; sha256: string; metadata: string | null; status: string; created_at: Date }>(`SELECT TOP (@limit) asset_id, storage_key, mime_type, byte_size, sha256, metadata, status, created_at
        FROM shap.assets WHERE workspace_id = @workspaceId AND status = 'ready' ORDER BY created_at DESC;`);
    const items = await Promise.all(result.recordset.map(async (row) => {
      let metadata: Record<string, unknown> = {};
      try { metadata = row.metadata ? JSON.parse(row.metadata) : {}; } catch { /* retain safe empty metadata */ }
      return {
        asset_id: row.asset_id,
        mime_type: row.mime_type,
        byte_size: Number(row.byte_size),
        sha256: row.sha256,
        metadata,
        status: row.status,
        created_at: row.created_at,
        download_url: privateAssetUrl(row.asset_id, true),
      };
    }));
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "Assets could not be loaded. Check database and storage configuration.", code: "ASSETS_UNAVAILABLE" }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ message: "Sign in before uploading files.", code: "UNAUTHENTICATED" }, { status: 401 });
  if (!storageConfigured()) return NextResponse.json({ message: "Private file storage is not configured. Connect a private Vercel Blob store to this project.", code: "STORAGE_NOT_CONFIGURED" }, { status: 503 });

  let form: FormData;
  try { form = await request.formData(); }
  catch { return NextResponse.json({ message: "Provide a multipart form upload.", code: "INVALID_UPLOAD" }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ message: "Choose a file to upload.", code: "FILE_REQUIRED" }, { status: 400 });
  if (!allowedMime.has(file.type)) return NextResponse.json({ message: "This file type is not supported.", code: "UNSUPPORTED_FILE_TYPE" }, { status: 415 });
  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) return NextResponse.json({ message: "Files must be between 1 byte and 4 MB on the standard Vercel Functions request limit.", code: "FILE_TOO_LARGE" }, { status: 413 });

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!verifyFileSignature(file.type, bytes)) return NextResponse.json({ message: "The uploaded file content does not match its declared type.", code: "FILE_SIGNATURE_INVALID" }, { status: 415 });
  const assetId = randomUUID();
  const storageKey = `${session.workspace.workspace_id}/assets/${assetId}`;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const safeName = file.name.replace(/[\r\n\\/]/g, "_").slice(0, 240);
  try {
    await putPrivateObject(storageKey, bytes, file.type);
    try {
      const pool = await getSqlPool();
      await pool.request()
        .input("assetId", sql.UniqueIdentifier, assetId)
        .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
        .input("userId", sql.UniqueIdentifier, session.user.user_id)
        .input("storageKey", sql.NVarChar(1000), storageKey)
        .input("mimeType", sql.VarChar(255), file.type)
        .input("byteSize", sql.BigInt, file.size)
        .input("sha256", sql.Char(64), sha256)
        .input("metadata", sql.NVarChar(sql.MAX), JSON.stringify({ original_name: safeName }))
        .query(`INSERT INTO shap.assets (asset_id, workspace_id, uploaded_by_user_id, storage_key, mime_type, byte_size, sha256, metadata, status)
          VALUES (@assetId, @workspaceId, @userId, @storageKey, @mimeType, @byteSize, @sha256, @metadata, 'ready');`);
    } catch (error) {
      const { deletePrivateObject } = await import("@/lib/server/storage");
      await deletePrivateObject(storageKey).catch(() => undefined);
      throw error;
    }
    return NextResponse.json({ asset_id: assetId, mime_type: file.type, byte_size: file.size, status: "ready", metadata: { original_name: safeName } }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "The file could not be stored. Check the Vercel Blob connection and Neon PostgreSQL connectivity.", code: "UPLOAD_FAILED" }, { status: 503 });
  }
}
