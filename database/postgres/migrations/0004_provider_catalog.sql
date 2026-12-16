-- Retire unverified development placeholders without deleting history.
UPDATE shap.models
SET is_active = FALSE
WHERE model_key IN ('gemini-4-hydrogen', 'gemini-3.5-flash');
