import "server-only";
import { serverEnv, imageConfigured } from "@/lib/server/env";

export type ImageReference = { bytes: Uint8Array; mimeType: string; filename: string };
export type GeneratedImage = { bytes: Buffer; mimeType: string; revisedPrompt?: string };

export class ImageProviderError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status = 502, retryable = false) {
    super(message);
    this.name = "ImageProviderError";
    this.status = status;
    this.retryable = retryable;
  }
}

const MODEL_DEFAULT = "@cf/black-forest-labs/flux-2-klein-4b";

export function imageApiReady() {
  return imageConfigured();
}

function modelEndpoint() {
  if (!serverEnv.image.accountId) throw new ImageProviderError("Add CLOUDFLARE_ACCOUNT_ID in Vercel Environment Variables.", 503);
  if (!serverEnv.image.apiKey) throw new ImageProviderError("Add CLOUDFLARE_API_TOKEN in Vercel Environment Variables.", 503);
  const model = serverEnv.image.model || MODEL_DEFAULT;
  if (!/^@cf\/[a-z0-9-]+\/[a-z0-9-]+$/i.test(model)) throw new ImageProviderError("CLOUDFLARE_IMAGE_MODEL is not a valid Workers AI model identifier.", 503);
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(serverEnv.image.accountId)}/ai/run/${model}`;
}

function detectMime(bytes: Buffer) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return "application/octet-stream";
}

async function decodeResult(response: Response): Promise<GeneratedImage> {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.startsWith("image/")) {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 128 || bytes.length > 25 * 1024 * 1024) throw new ImageProviderError("Cloudflare returned an invalid image size.");
    return { bytes, mimeType: detectMime(bytes) };
  }
  const payload = await response.json().catch(() => null) as {
    success?: boolean;
    errors?: Array<{ message?: string; code?: number }>;
    result?: { image?: string; mime_type?: string };
  } | null;
  const image = payload?.result?.image;
  if (!response.ok || payload?.success === false || !image) {
    const status = response.status || 502;
    const retryable = status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
    const cloudflareMessage = payload?.errors?.map((item) => item.message).filter(Boolean).join("; ") || "";
    const message = status === 401 || status === 403
      ? "Cloudflare rejected the Workers AI token. Check CLOUDFLARE_API_TOKEN and its Workers AI permissions."
      : status === 429
        ? "Cloudflare Workers AI is rate-limiting this request or the free daily Neuron allowance has been reached. Check Workers AI usage and retry after the daily reset."
        : status >= 500
          ? "Cloudflare Workers AI is temporarily unavailable. Retry shortly."
          : `Cloudflare Workers AI failed (${status}). ${cloudflareMessage.slice(0, 250)}`;
    throw new ImageProviderError(message, status, retryable);
  }
  const bytes = Buffer.from(image, "base64");
  const mimeType = detectMime(bytes);
  if (bytes.length < 128 || bytes.length > 25 * 1024 * 1024 || !mimeType.startsWith("image/")) {
    throw new ImageProviderError("Cloudflare returned an invalid or unsupported image payload.");
  }
  return { bytes, mimeType };
}

async function invokeCloudflare(form: FormData, signal?: AbortSignal) {
  const response = await fetch(modelEndpoint(), {
    method: "POST",
    headers: { Authorization: `Bearer ${serverEnv.image.apiKey}`, Accept: "application/json, image/*" },
    body: form,
    signal: signal || AbortSignal.timeout(serverEnv.image.timeoutMs),
    cache: "no-store",
  });
  return decodeResult(response);
}

function normaliseDimensions(width: number, height: number) {
  const safeWidth = Math.max(256, Math.min(1920, Math.round(width / 64) * 64));
  const safeHeight = Math.max(256, Math.min(1920, Math.round(height / 64) * 64));
  return { width: safeWidth, height: safeHeight };
}

export async function generateImages(input: { prompt: string; width: number; height: number; count: number; signal?: AbortSignal }) {
  if (!imageApiReady()) throw new ImageProviderError("Image generation is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Environment Variables, then redeploy.", 503);
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > 2048) throw new ImageProviderError("FLUX.2 Klein prompts must contain 1–2,048 characters.", 400);
  const { width, height } = normaliseDimensions(input.width, input.height);
  const count = Math.max(1, Math.min(4, Math.floor(input.count || 1)));
  const outputs: GeneratedImage[] = [];
  // Generate sequentially to avoid bursts that consume the daily free allowance at once.
  for (let index = 0; index < count; index += 1) {
    const form = new FormData();
    form.set("prompt", prompt);
    form.set("width", String(width));
    form.set("height", String(height));
    awaitAbort(input.signal);
    outputs.push(await invokeCloudflare(form, input.signal));
  }
  return outputs;
}

export async function editImages(input: { prompt: string; references: ImageReference[]; count: number; width?: number; height?: number; signal?: AbortSignal }) {
  if (!imageApiReady()) throw new ImageProviderError("Image editing is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.", 503);
  if (!input.references.length) throw new ImageProviderError("Image editing requires at least one reference image.", 400);
  if (input.references.length > 4) throw new ImageProviderError("FLUX.2 Klein supports up to four reference images.", 400);
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > 2048) throw new ImageProviderError("FLUX.2 Klein prompts must contain 1–2,048 characters.", 400);
  const { width, height } = normaliseDimensions(input.width || 1024, input.height || 1024);
  const count = Math.max(1, Math.min(4, Math.floor(input.count || 1)));
  const outputs: GeneratedImage[] = [];
  for (let index = 0; index < count; index += 1) {
    const form = new FormData();
    form.set("prompt", prompt);
    form.set("width", String(width));
    form.set("height", String(height));
    input.references.forEach((reference, imageIndex) => {
      const copy = new Uint8Array(reference.bytes.byteLength);
      copy.set(reference.bytes);
      form.set(`input_image_${imageIndex}`, new Blob([copy], { type: reference.mimeType }), reference.filename || `reference-${imageIndex + 1}.png`);
    });
    awaitAbort(input.signal);
    outputs.push(await invokeCloudflare(form, input.signal));
  }
  return outputs;
}

function awaitAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new ImageProviderError("Image generation was cancelled before the next variation started.", 499, false);
}
