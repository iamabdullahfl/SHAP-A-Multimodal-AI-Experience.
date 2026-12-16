# Groq vision image-limit fix

Groq's configured vision model accepts at most three images in a single request. The limit applies across the complete conversation input, not separately to each message.

SHAP now:

- Rejects a new chat turn with more than three attached images using `TOO_MANY_IMAGES` and a clear user-facing message.
- Hydrates only the newest three historical image attachments from private storage, leaving older attachments stored and visible in conversation history.
- Applies a final provider-side cap across the complete transcript. The newest images are retained first, so current-turn images take priority over older images.
- Includes a deterministic regression test with five images spread across prior and current turns; it verifies that exactly the newest three are sent to Groq.

No environment-variable names, API keys, database schema, or existing migration files were changed for this fix. No new migration is required.

## Verification

Passed deterministic tests:

- PostgreSQL migration contract tests.
- PostgreSQL query compatibility tests, including the 42P18 parameter-type regression.
- Provider contract tests, including Groq vision request image-count enforcement.

These tests use mocked provider calls. A live Groq request and full production build still require the deployed Preview environment and installed project dependencies.
