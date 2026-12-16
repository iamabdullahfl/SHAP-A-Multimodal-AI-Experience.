-- Switch the runtime chat provider catalog from the historical xAI seed to Groq.
-- The legacy xAI provider is disabled rather than deleted, preserving foreign keys
-- from any existing workspace/model records.
INSERT INTO shap.model_providers (code, name, api_base_url, status)
VALUES ('groq', 'Groq', 'https://api.groq.com/openai/v1', 'active')
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  api_base_url = EXCLUDED.api_base_url,
  status = 'active';

UPDATE shap.model_providers
SET status = 'disabled'
WHERE code = 'xai';

UPDATE shap.models
SET is_active = FALSE
WHERE provider_id IN (SELECT provider_id FROM shap.model_providers WHERE code = 'xai');

INSERT INTO shap.models
  (provider_id, model_key, display_name, modality, context_window, capabilities, is_active)
SELECT
  provider_id,
  'openai/gpt-oss-120b',
  'GPT OSS 120B · Groq',
  'text',
  131072,
  '{"responses_api":true,"streaming":true,"tools":true,"reasoning":true}',
  TRUE
FROM shap.model_providers
WHERE code = 'groq'
ON CONFLICT (provider_id, model_key) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  modality = EXCLUDED.modality,
  context_window = EXCLUDED.context_window,
  capabilities = EXCLUDED.capabilities,
  is_active = TRUE;
