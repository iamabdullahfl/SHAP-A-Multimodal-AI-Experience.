import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";
import { putPrivateObject } from "@/lib/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const AUDIO_TYPES = new Set([
  "audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/mp4",
  "audio/m4a", "audio/webm", "audio/ogg", "audio/flac", "audio/aac",
]);

function safeError(status: number) {
  if (status === 401 || status === 403) return "Cloudflare rejected the configured API token. Check Workers AI permissions.";
  if (status === 429) return "The transcription provider rate limit was reached. Wait and try again.";
  if (status === 400 || status === 415) return "The transcription provider could not read this audio format. Try MP3, WAV, M4A or WebM.";
  return "The transcription provider could not complete the request.";
}

function extractTranscript(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const root = payload as Record<string, unknown>;
  const result = (root.result && typeof root.result === "object" ? root.result : root) as Record<string, unknown>;
  if (typeof result.text === "string") return result.text.trim();
  const results = result.results as Record<string, unknown> | undefined;
  const channels = results?.channels;
  if (Array.isArray(channels)) {
    const firstChannel = channels[0] as Record<string, unknown> | undefined;
    const alternatives = firstChannel?.alternatives;
    if (Array.isArray(alternatives)) {
      const first = alternatives[0] as Record<string, unknown> | undefined;
      if (typeof first?.transcript === "string") return first.transcript.trim();
    }
  }
  return "";
}

function signatureMatches(mime: string, bytes: Buffer) {
  if (mime === "audio/wav" || mime === "audio/x-wav") return bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE";
  if (mime === "audio/mpeg" || mime === "audio/mp3") return bytes.toString("ascii", 0, 3) === "ID3" || (bytes.length > 1 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (mime === "audio/mp4" || mime === "audio/m4a") return bytes.length > 12 && bytes.toString("ascii", 4, 8) === "ftyp";
  if (mime === "audio/webm") return bytes.length > 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (mime === "audio/ogg") return bytes.toString("ascii", 0, 4) === "OggS";
  if (mime === "audio/flac") return bytes.toString("ascii", 0, 4) === "fLaC";
  if (mime === "audio/aac") return bytes.length > 2 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0;
  return false;
}

export async function POST(request: Request) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ code: "UNAUTHENTICATED", message: "Sign in before transcribing audio." }, { status: 401 });
  if (!serverEnv.providers.cloudflareAccountId || !serverEnv.providers.cloudflareApiToken) {
    return NextResponse.json({ code: "AUDIO_PROVIDER_NOT_CONFIGURED", message: "Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Environment Variables, then redeploy." }, { status: 503 });
  }

  let form: FormData;
  try { form = await request.formData(); }
  catch { return NextResponse.json({ code: "INVALID_UPLOAD", message: "Provide audio as a multipart file upload." }, { status: 400 }); }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ code: "FILE_REQUIRED", message: "Choose an audio file to transcribe." }, { status: 400 });
  if (!AUDIO_TYPES.has(file.type)) return NextResponse.json({ code: "UNSUPPORTED_AUDIO_TYPE", message: "Use MP3, WAV, M4A, WebM, OGG, FLAC or AAC audio." }, { status: 415 });
  if (file.size <= 0 || file.size > MAX_AUDIO_BYTES) return NextResponse.json({ code: "AUDIO_SIZE_INVALID", message: "Audio files must be between 1 byte and 4 MB on the standard Vercel Functions request limit." }, { status: 413 });

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!signatureMatches(file.type, bytes)) return NextResponse.json({ code: "AUDIO_SIGNATURE_INVALID", message: "The audio file contents do not match the declared format." }, { status: 415 });

  const modelKey = "@cf/deepgram/nova-3";
  const model = await getSqlPool().then((pool) => pool.request()
    .input("modelKey", sql.VarChar(150), modelKey)
    .query<{ model_id: string }>(`SELECT TOP (1) m.model_id FROM shap.models m
      INNER JOIN shap.model_providers p ON p.provider_id = m.provider_id
      WHERE p.code = 'cloudflare' AND p.status = 'active' AND m.model_key = @modelKey AND m.is_active = TRUE AND m.modality = 'audio';`))
    .catch(() => null);
  if (!model?.recordset[0]) return NextResponse.json({ code: "AUDIO_MODEL_NOT_REGISTERED", message: "Redeploy to apply SHAP’s automatic PostgreSQL audio-model migration." }, { status: 503 });

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${serverEnv.providers.cloudflareAccountId}/ai/run/${modelKey}`;
  let providerResponse: Response;
  try {
    providerResponse = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${serverEnv.providers.cloudflareApiToken}`, "Content-Type": file.type },
      body: bytes,
      signal: AbortSignal.timeout(52_000),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json({ code: "TRANSCRIPTION_PROVIDER_UNAVAILABLE", message: "The transcription provider could not be reached. Try again later." }, { status: 502 });
  }
  const payload = await providerResponse.json().catch(() => null) as { success?: boolean } | null;
  if (!providerResponse.ok || payload?.success === false) {
    return NextResponse.json({ code: "TRANSCRIPTION_FAILED", message: safeError(providerResponse.status) }, { status: providerResponse.status === 429 ? 429 : 502 });
  }
  const transcript = extractTranscript(payload);
  if (!transcript) return NextResponse.json({ code: "EMPTY_TRANSCRIPT", message: "The provider returned no transcript. Check that the audio contains clear speech." }, { status: 422 });

  // Chat voice input is transient: do not persist the source recording to Blob
  // or create an asset row. Studio/library transcription keeps durable storage.
  if (form.get("persist") !== "false") {
    const assetId = randomUUID();
    const storageKey = `${session.workspace.workspace_id}/audio/transcriptions/${assetId}`;
    const safeName = file.name.replace(/[\r\n\\/]/g, "_").slice(0, 240);
    const metadata = JSON.stringify({ original_name: safeName, transcription: transcript, transcription_model: modelKey, provider: "cloudflare-workers-ai", language: typeof form.get("language") === "string" ? form.get("language") : null });
    try {
      await putPrivateObject(storageKey, bytes, file.type);
      const digest = createHash("sha256").update(bytes).digest("hex");
      const pool = await getSqlPool();
      await pool.request()
        .input("assetId", sql.UniqueIdentifier, assetId)
        .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
        .input("userId", sql.UniqueIdentifier, session.user.user_id)
        .input("storageKey", sql.NVarChar(1000), storageKey)
        .input("mimeType", sql.VarChar(255), file.type)
        .input("byteSize", sql.BigInt, file.size)
        .input("sha256", sql.Char(64), digest)
        .input("metadata", sql.NVarChar(sql.MAX), metadata)
        .query(`INSERT INTO shap.assets (asset_id, workspace_id, uploaded_by_user_id, storage_key, mime_type, byte_size, sha256, metadata, status)
          VALUES (@assetId, @workspaceId, @userId, @storageKey, @mimeType, @byteSize, @sha256, @metadata, 'ready');`);
      return NextResponse.json({ text: transcript, transcript, asset_id: assetId, model: modelKey, status: "succeeded" }, { status: 201, headers: { "Cache-Control": "no-store" } });
    } catch {
      return NextResponse.json({ code: "TRANSCRIPT_SAVE_FAILED", message: "Audio was transcribed, but the source file could not be saved to the private Library. Check Neon PostgreSQL and private Vercel Blob connectivity." }, { status: 503 });
    }
  }

  return NextResponse.json({ text: transcript, transcript, model: modelKey, status: "succeeded" }, { status: 200, headers: { "Cache-Control": "no-store" } });
}
