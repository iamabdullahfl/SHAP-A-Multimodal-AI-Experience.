# SHAP — Groq Provider Setup

## Groq chat and agent reasoning

Keep the existing environment-variable names in Vercel; no renaming is required:

```dotenv
XAI_API_KEY=your_groq_api_key_from_console_groq_com
XAI_MODEL=openai/gpt-oss-120b
XAI_VISION_MODEL=qwen/qwen3.8-27b
CHAT_API_TIMEOUT_MS=120000
CHAT_API_MAX_OUTPUT_TOKENS=4096
```

`XAI_API_KEY` keeps its existing Vercel name; only its value is the Groq API key. The variable name is retained solely for compatibility with the existing deployment. Do not create a new `GROQ_API_KEY` variable for this SHAP build.

SHAP sends requests to `https://api.groq.com/openai/v1/responses` using Groq's Responses API. The default model is `openai/gpt-oss-120b`; set `XAI_MODEL` to another model ID available to your Groq account when needed. If the old `XAI_MODEL=grok-4.7` value is still present, SHAP automatically falls back to `openai/gpt-oss-120b` because `grok-4.7` is an xAI model ID, not a Groq model ID.

The adapter sends the full transcript on each turn. It deliberately omits Groq-unsupported Responses API fields such as `store` and `include`. Text requests use `XAI_MODEL`; conversations containing images automatically use `XAI_VISION_MODEL` (default `qwen/qwen3.8-27b`) and Groq's documented Responses API image input format. The composer limits a single request to three images to match Groq's documented Qwen 3.8 image limit.

For identity and other fact-finding prompts (for example, “Who is …?”, “What is …?”, latest/current/news/research questions), SHAP can use Groq's built-in `browser_search` tool with GPT-OSS. This does not require a separate Tavily key or an additional environment variable. The search-enabled route uses Groq's Chat Completions endpoint because Groq documents browser search there. Image prompts are routed to the vision model and do not invoke browser search in the same request.

The Groq Responses API is currently documented as beta; validate live response streaming, model access, usage limits, browser-search availability and image inputs in a Vercel Preview deployment before Production.

## Cloudflare Workers AI — image generation/editing

The separate Cloudflare configuration remains unchanged:

```dotenv
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=
CLOUDFLARE_IMAGE_MODEL=@cf/black-forest-labs/flux-2-klein-4b
```

## Troubleshooting

- HTTP 401/403: check the Groq key value stored in `XAI_API_KEY`.
- HTTP 404/model errors: check that `XAI_MODEL` is an active model ID in your Groq account.
- HTTP 400: SHAP now returns Groq's provider error detail in the API error message; use that detail to identify any model-specific unsupported option.
- HTTP 429: check Groq account rate limits and usage.
