# Chat, vision, Markdown and factual-search patch

## Changes

- Routes any conversation containing image attachments to `XAI_VISION_MODEL` (default `qwen/qwen3.8-27b`) instead of the text-only GPT-OSS default.
- Keeps the existing `XAI_API_KEY` and `XAI_MODEL` environment-variable names.
- Uses Groq Responses API `input_image` parts with `detail: auto` for vision requests.
- Limits chat attachments to three images per request to match Groq Qwen 3.8's documented image limit.
- Uses Groq built-in `browser_search` for identity, definition, current, news and research-style text questions when the configured model is GPT-OSS 20B/120B. This route uses Chat Completions non-streaming mode as documented, then re-emits the result as SHAP's SSE stream. No Tavily key is required for this built-in search path.
- Renders chat output with `react-markdown` and `remark-gfm` for headings, tables, lists, fenced code, blockquotes and links. Raw HTML is not enabled.
- Adds styling for rendered Markdown and documents `XAI_VISION_MODEL`.

## Verification

`npm test` passes:
- PostgreSQL migration contract tests.
- PostgreSQL query compatibility tests, including 42P18 parameter typing regression.
- Provider contracts for Groq text, vision routing, browser search request and stream normalization, and Cloudflare FLUX.
- TypeScript/TSX syntax transpilation scan (65 files).

## Not verified

The package registry timed out during `npm install --package-lock-only`. Consequently dependencies could not be installed in this environment; full `tsc --noEmit`, ESLint and `next build` could not be meaningfully verified. The typecheck attempt reports missing installed packages/types (e.g. `next`, `pg`, `@vercel/queue`, `@types/node`), not a clean typecheck result. Live Groq requests and live browser search/vision behavior still require a Vercel Preview test.


## Final integration pass

- Removed Video and 3D from active Creative Studio navigation; they remain out of scope.
- Replaced the always-“Not connected” capability panel with configuration-derived Groq/Cloudflare states. A configured state is explicitly labelled “test required” and is not presented as live health.
- Added “Analyze transcript in Chat” to the audio workflow. This sends the transcript (not the original audio waveform) to the configured chat model for summarization and extraction.
- Updated PRODUCT.md and TEST-REPORT.md to distinguish implemented features from remaining gaps.
