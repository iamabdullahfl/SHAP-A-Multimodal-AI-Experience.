import "server-only";
import { getSqlPool, sql } from "@/lib/server/db";
import { serverEnv, chatConfigured, imageConfigured } from "@/lib/server/env";

type ModelRow = { model_id: string; model_key: string };

async function upsertProviderModel(input: {
  providerCode: string;
  providerName: string;
  baseUrl: string;
  modelKey: string;
  displayName: string;
  modality: "text" | "image";
  capabilities: string;
  contextWindow?: number | null;
}) {
  const pool = await getSqlPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const provider = await new sql.Request(transaction)
      .input("providerCode", sql.VarChar(50), input.providerCode)
      .input("providerName", sql.NVarChar(200), input.providerName)
      .input("baseUrl", sql.NVarChar(500), input.baseUrl)
      .query<{ provider_id: string }>(`
        INSERT INTO shap.model_providers (code, name, api_base_url, status)
        VALUES (@providerCode, @providerName, @baseUrl, 'active')
        ON CONFLICT (code) DO UPDATE SET
          name = EXCLUDED.name,
          api_base_url = EXCLUDED.api_base_url,
          status = 'active'
        RETURNING provider_id;
      `);
    const providerId = provider.recordset[0]?.provider_id;
    if (!providerId) throw new Error(`Could not register provider ${input.providerCode}.`);

    const model = await new sql.Request(transaction)
      .input("providerId", sql.UniqueIdentifier, providerId)
      .input("modelKey", sql.VarChar(150), input.modelKey)
      .input("displayName", sql.NVarChar(200), input.displayName)
      .input("capabilities", sql.NVarChar(sql.MAX), input.capabilities)
      .input("contextWindow", sql.Int, input.contextWindow ?? null)
      .input("modality", sql.VarChar(20), input.modality)
      .query<ModelRow>(`
        INSERT INTO shap.models
          (provider_id, model_key, display_name, modality, context_window, capabilities, is_active)
        VALUES (@providerId, @modelKey, @displayName, @modality, @contextWindow, @capabilities, TRUE)
        ON CONFLICT (provider_id, model_key) DO UPDATE SET
          display_name = EXCLUDED.display_name,
          modality = EXCLUDED.modality,
          context_window = EXCLUDED.context_window,
          capabilities = EXCLUDED.capabilities,
          is_active = TRUE
        RETURNING model_id, model_key;
      `);
    await transaction.commit();
    const result = model.recordset[0];
    if (!result) throw new Error(`Could not register model ${input.modelKey}.`);
    return result;
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    throw error;
  }
}

export async function ensureChatModelRegistered() {
  if (!chatConfigured()) throw new Error("Add XAI_API_KEY in Vercel Environment Variables. XAI_MODEL is optional and defaults to openai/gpt-oss-120b.");
  if (serverEnv.chat.model.length > 150) throw new Error("XAI_MODEL must be 150 characters or fewer for the SHAP model catalog.");
  return upsertProviderModel({
    providerCode: "groq",
    providerName: "Groq",
    baseUrl: serverEnv.chat.baseUrl,
    modelKey: serverEnv.chat.model,
    displayName: `Groq · ${serverEnv.chat.model}`,
    modality: "text",
    contextWindow: null,
    capabilities: JSON.stringify({ streaming: true, responses_api: true, tools: true, reasoning: true, vision: "model-dependent" }),
  });
}

export async function ensureImageModelRegistered() {
  if (!imageConfigured()) throw new Error("Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Environment Variables.");
  if (serverEnv.image.model.length > 150) throw new Error("CLOUDFLARE_IMAGE_MODEL must be 150 characters or fewer.");
  return upsertProviderModel({
    providerCode: "cloudflare",
    providerName: "Cloudflare Workers AI",
    baseUrl: serverEnv.image.baseUrl,
    modelKey: serverEnv.image.model,
    displayName: serverEnv.image.model,
    modality: "image",
    capabilities: JSON.stringify({ text_to_image: true, image_edit: true, reference_images: 4 }),
  });
}
