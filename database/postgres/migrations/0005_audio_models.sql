INSERT INTO shap.model_providers (code, name, api_base_url, status)
VALUES ('cloudflare', 'Cloudflare Workers AI', 'https://api.cloudflare.com/client/v4', 'active')
ON CONFLICT (code) DO NOTHING;

INSERT INTO shap.models (provider_id, model_key, display_name, modality, capabilities, is_active)
SELECT provider_id, '@cf/deepgram/nova-3', 'Deepgram Nova-3', 'audio',
       '{"transcription":true,"batch":true,"language_detection":true}', TRUE
FROM shap.model_providers WHERE code = 'cloudflare'
ON CONFLICT (provider_id, model_key) DO NOTHING;

INSERT INTO shap.models (provider_id, model_key, display_name, modality, capabilities, is_active)
SELECT provider_id, '@cf/deepgram/aura-2-en', 'Deepgram Aura-2 English', 'audio',
       '{"text_to_speech":true,"voices":["luna","hera","asteria","orion"],"format":"mp3"}', TRUE
FROM shap.model_providers WHERE code = 'cloudflare'
ON CONFLICT (provider_id, model_key) DO NOTHING;
