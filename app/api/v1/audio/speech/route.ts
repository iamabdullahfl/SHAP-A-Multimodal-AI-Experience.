import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";
import { privateAssetUrl, putPrivateObject } from "@/lib/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MODEL_KEY = "@cf/deepgram/aura-2-en";
const SPEAKERS: Record<string, string> = { neutral: "luna", warm: "hera", bright: "asteria", narration: "orion" };

function extractAudio(payload: unknown) {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const result = (root.result && typeof root.result === "object" ? root.result : root) as Record<string, unknown>;
  const encoded = result.audio;
  if (typeof encoded === "string") {
    const bytes = Buffer.from(encoded, "base64");
    return bytes.length > 128 ? bytes : null;
  }
  if (Array.isArray(encoded) && encoded.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)) {
    const bytes = Buffer.from(encoded as number[]);
    return bytes.length > 128 ? bytes : null;
  }
  return null;
}

export async function POST(request: Request) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return NextResponse.json({ code: "UNAUTHENTICATED", message: "Sign in before generating speech." }, { status: 401 });
  if (!serverEnv.providers.cloudflareAccountId || !serverEnv.providers.cloudflareApiToken) {
    return NextResponse.json({ code: "AUDIO_PROVIDER_NOT_CONFIGURED", message: "Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Environment Variables, then redeploy." }, { status: 503 });
  }

  let body: { text?: unknown; voice?: unknown };
  try { body = await request.json() as { text?: unknown; voice?: unknown }; }
  catch { return NextResponse.json({ code: "INVALID_JSON", message: "Provide a valid JSON request." }, { status: 400 }); }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 7000) return NextResponse.json({ code: "INVALID_TEXT", message: "Speech text must contain 1–7,000 characters." }, { status: 400 });
  const speaker = typeof body.voice === "string" ? SPEAKERS[body.voice] || SPEAKERS.neutral : SPEAKERS.neutral;

  const model = await getSqlPool().then((pool) => pool.request()
    .input("modelKey", sql.VarChar(150), MODEL_KEY)
    .query<{ model_id: string }>(`SELECT TOP (1) m.model_id FROM shap.models m
      INNER JOIN shap.model_providers p ON p.provider_id = m.provider_id
      WHERE p.code = 'cloudflare' AND p.status = 'active' AND m.model_key = @modelKey AND m.is_active = TRUE AND m.modality = 'audio';`))
    .catch(() => null);
  if (!model?.recordset[0]) return NextResponse.json({ code: "AUDIO_MODEL_NOT_REGISTERED", message: "Redeploy to apply SHAP’s automatic PostgreSQL audio-model migration." }, { status: 503 });

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${serverEnv.providers.cloudflareAccountId}/ai/run/${MODEL_KEY}`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${serverEnv.providers.cloudflareApiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text, speaker, encoding: "mp3" }),
      signal: AbortSignal.timeout(52_000),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json({ code: "SPEECH_PROVIDER_UNAVAILABLE", message: "The speech provider could not be reached. Try again later." }, { status: 502 });
  }
  if (!response.ok) {
    const message = response.status === 429
      ? "The speech provider rate limit was reached. Wait and try again."
      : response.status === 401 || response.status === 403
        ? "Cloudflare rejected the configured token. Check Workers AI permissions."
        : "Speech synthesis failed. Check the request and try again.";
    return NextResponse.json({ code: "SPEECH_GENERATION_FAILED", message }, { status: response.status === 429 ? 429 : 502 });
  }

  const contentType = response.headers.get("content-type") || "";
  let audioBytes: Buffer | null = null;
  if (contentType.includes("audio/")) {
    audioBytes = Buffer.from(await response.arrayBuffer());
  } else {
    const payload = await response.json().catch(() => null);
    audioBytes = extractAudio(payload);
  }
  if (!audioBytes || audioBytes.length <= 128 || audioBytes.length > 25 * 1024 * 1024) {
    return NextResponse.json({ code: "INVALID_SPEECH_OUTPUT", message: "The speech provider returned an invalid audio payload." }, { status: 502 });
  }

  const assetId = randomUUID();
  const storageKey = `${session.workspace.workspace_id}/generated/audio/${assetId}.mp3`;
  const metadata = JSON.stringify({ generated: true, text, provider: "cloudflare-workers-ai", model: MODEL_KEY, speaker, output_format: "mp3" });
  try {
    await putPrivateObject(storageKey, audioBytes, "audio/mpeg");
    const digest = createHash("sha256").update(audioBytes).digest("hex");
    const pool = await getSqlPool();
    await pool.request()
      .input("assetId", sql.UniqueIdentifier, assetId)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .input("storageKey", sql.NVarChar(1000), storageKey)
      .input("byteSize", sql.BigInt, audioBytes.length)
      .input("sha256", sql.Char(64), digest)
      .input("metadata", sql.NVarChar(sql.MAX), metadata)
      .query(`INSERT INTO shap.assets (asset_id, workspace_id, uploaded_by_user_id, storage_key, mime_type, byte_size, sha256, metadata, status)
        VALUES (@assetId, @workspaceId, @userId, @storageKey, 'audio/mpeg', @byteSize, @sha256, @metadata, 'ready');`);
  } catch {
    return NextResponse.json({ code: "SPEECH_SAVE_FAILED", message: "Speech was generated, but its audio asset could not be saved. Check Neon PostgreSQL and private Vercel Blob connectivity." }, { status: 503 });
  }

  const audioUrl = privateAssetUrl(assetId, true);
  return NextResponse.json({ asset_id: assetId, audio_url: audioUrl, status: "succeeded", model: MODEL_KEY }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
