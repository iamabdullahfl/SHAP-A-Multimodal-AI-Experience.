import "server-only";

function value(name: string, fallback = "") {
  return (process.env[name] ?? fallback).trim();
}

function bool(name: string, fallback: boolean) {
  const raw = value(name);
  if (!raw) return fallback;
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

function integer(name: string, fallback: number) {
  const parsed = Number.parseInt(value(name), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const serverEnv = {
  appUrl: value("APP_URL"),
  emailFrom: value("EMAIL_FROM"),
  cronSecret: value("CRON_SECRET"),
  qwenInferenceUrl: value("QWEN_INFERENCE_URL"),
  qwenInferenceApiKey: value("QWEN_INFERENCE_API_KEY"),
  chat: {
    // Keep the deployed XAI_API_KEY / XAI_MODEL names for compatibility.
    // The credential value is a Groq API key; the adapter targets Groq below.
    apiKey: value("XAI_API_KEY") || value("GROK_API_KEY") || value("CHAT_API"),
    baseUrl: "https://api.groq.com/openai/v1",
    model: (() => {
      const configured = value("XAI_MODEL") || value("GROK_MODEL");
      // A previous deployment may still have XAI_MODEL=grok-4.7. That model
      // belongs to xAI and is not a Groq model, so safely fall back to Groq's
      // currently documented production model rather than submitting it.
      return !configured || configured.toLowerCase().startsWith("grok-")
        ? "openai/gpt-oss-120b"
        : configured;
    })(),
    visionModel: value("XAI_VISION_MODEL") || "qwen/qwen3.8-27b",
    protocol: "groq-responses",
    timeoutMs: integer("CHAT_API_TIMEOUT_MS", 120_000),
    maxOutputTokens: integer("CHAT_API_MAX_OUTPUT_TOKENS", 4096),
  },
  image: {
    // Cloudflare Workers AI is the primary image provider. IMAGE_API remains
    // an optional token alias for older env files, not a different protocol.
    apiKey: value("CLOUDFLARE_API_TOKEN") || value("IMAGE_API"),
    accountId: value("CLOUDFLARE_ACCOUNT_ID"),
    baseUrl: "https://api.cloudflare.com/client/v4",
    model: value("CLOUDFLARE_IMAGE_MODEL") || "@cf/black-forest-labs/flux-2-klein-4b",
    protocol: "cloudflare-workers-ai",
    editUrl: "",
    allowedHosts: [],
    timeoutMs: integer("IMAGE_API_TIMEOUT_MS", 120_000),
  },
  databaseUrl: value("DATABASE_URL") || value("POSTGRES_URL") || value("DATABASE_URL_UNPOOLED") || value("POSTGRES_URL_NON_POOLING"),
  providers: {
    tavily: value("TAVILY_API_KEY"),
    cloudflareAccountId: value("CLOUDFLARE_ACCOUNT_ID"),
    cloudflareApiToken: value("CLOUDFLARE_API_TOKEN"),
    resend: value("RESEND_API_KEY"),
  },
  storage: {
    // On Vercel, private Blob uses project-scoped OIDC. This token is only
    // needed for local development outside a linked Vercel deployment.
    blobToken: value("BLOB_READ_WRITE_TOKEN"),
  },
} as const;

export function databaseConfigured() {
  return Boolean(serverEnv.databaseUrl);
}

export function chatConfigured() {
  return Boolean(serverEnv.chat.apiKey && serverEnv.chat.model && serverEnv.chat.protocol === "groq-responses");
}

export function imageConfigured() {
  return Boolean(serverEnv.image.apiKey && serverEnv.image.accountId && /^@cf\/[a-z0-9-]+\/[a-z0-9-]+$/i.test(serverEnv.image.model) && serverEnv.image.protocol === "cloudflare-workers-ai");
}

export function providerReadiness() {
  const providers = [
    { connection_id: "groq-chat", provider: "groq", display_name: "Groq", env_var: "XAI_API_KEY (holds the Groq key; XAI_MODEL optional; defaults to openai/gpt-oss-120b)", capabilities: ["text", "reasoning", "tool calling", "streaming", `vision via ${serverEnv.chat.visionModel}`], configured: chatConfigured() },
    { connection_id: "cloudflare-flux", provider: "cloudflare", display_name: "Cloudflare · FLUX.2 Klein 4B", env_var: "CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN", capabilities: ["text-to-image", "reference-image editing", "up to four reference images"], configured: imageConfigured() },
    { connection_id: "cloudflare-audio", provider: "cloudflare", display_name: "Cloudflare · Audio", env_var: "CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN", capabilities: ["audio transcription", "English speech synthesis"], configured: Boolean(serverEnv.providers.cloudflareAccountId && serverEnv.providers.cloudflareApiToken) },
    { connection_id: "tavily-search", provider: "tavily", display_name: "Tavily Search", env_var: "TAVILY_API_KEY", capabilities: ["agent web search"], configured: Boolean(serverEnv.providers.tavily) },
    { connection_id: "vercel-blob", provider: "vercel", display_name: "Vercel Blob · Private", env_var: "Connect a private Blob store to the Vercel project; BLOB_READ_WRITE_TOKEN is optional for local development", capabilities: ["private uploads", "generated media", "agent artifacts"], configured: Boolean(serverEnv.storage.blobToken) },
    { connection_id: "resend-email", provider: "resend", display_name: "Resend", env_var: "RESEND_API_KEY + EMAIL_FROM", capabilities: ["password reset email"], configured: Boolean(serverEnv.providers.resend && serverEnv.emailFrom) },
  ];
  return providers.map((provider) => ({
    ...provider,
    status: provider.configured ? "configured" : provider.provider === "vercel" && value("VERCEL") === "1" ? "verification_required" : "missing_environment_variable",
  }));
}

export function environmentReadiness() {
  const providers = providerReadiness();
  return {
    database: databaseConfigured(),
    chat: chatConfigured(),
    image: imageConfigured(),
    audio: Boolean(serverEnv.providers.cloudflareAccountId && serverEnv.providers.cloudflareApiToken),
    // Queue availability cannot be proven by inspecting environment variables.
    // The Vercel queue trigger must be exercised in a real Preview deployment.
    queues: "requires_preview_delivery_test",
    providers: providers.map(({ provider, env_var, status }) => ({ provider, env_var, status })),
    storage: providers.find((provider) => provider.connection_id === "vercel-blob")?.status || "not_configured",
  };
}
