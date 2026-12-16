import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { getPrivateObject } from "@/lib/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function safeFilename(value: string) {
  return value.replace(/[\r\n\\";]/g, "_").slice(0, 180) || "download";
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ message: "Sign in to download this asset.", code: "UNAUTHENTICATED" }, { status: 401 });
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ message: "Asset identifier is invalid.", code: "INVALID_ASSET_ID" }, { status: 400 });
    }
    const pool = await getSqlPool();
    const result = await pool.request()
      .input("assetId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query<{ storage_key: string; mime_type: string; metadata: string | null }>(`SELECT TOP (1) storage_key, mime_type, metadata FROM shap.assets
        WHERE asset_id = @assetId AND workspace_id = @workspaceId AND status = 'ready';`);
    const asset = result.recordset[0];
    if (!asset) return NextResponse.json({ message: "Asset not found.", code: "ASSET_NOT_FOUND" }, { status: 404 });

    let filename = `shap-${id}`;
    try {
      const metadata = JSON.parse(asset.metadata || "{}");
      if (typeof metadata.original_name === "string") filename = metadata.original_name;
      else if (asset.mime_type.startsWith("image/")) filename += asset.mime_type === "image/jpeg" ? ".jpg" : asset.mime_type === "image/webp" ? ".webp" : ".png";
      else if (asset.mime_type === "audio/mpeg") filename += ".mp3";
    } catch { /* optional metadata */ }

    const stored = await getPrivateObject(asset.storage_key);
    const inline = request.nextUrl.searchParams.get("inline") === "1";
    return new NextResponse(new Uint8Array(stored.bytes), {
      status: 200,
      headers: {
        "Content-Type": asset.mime_type || stored.contentType || "application/octet-stream",
        "Content-Length": String(stored.bytes.byteLength),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeFilename(filename)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    return NextResponse.json({ message: "The asset download could not be prepared. Check private Blob and database connectivity.", code: "DOWNLOAD_FAILED" }, { status: 503 });
  }
}
