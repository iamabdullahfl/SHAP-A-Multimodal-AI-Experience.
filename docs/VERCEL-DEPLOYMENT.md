# Vercel deployment

## 1. Connect Neon

1. Connect the existing Neon PostgreSQL database through Vercel Marketplace.
2. Confirm `DATABASE_URL` and `DATABASE_URL_UNPOOLED` are available in Preview and Production.
3. The application creates its schema automatically during the first Vercel build. Do not manually create tables or run the SQL Server source script.

## 2. Connect repository

1. Push the `shap-platform` directory to GitHub and import that repository into Vercel.
2. Keep Root Directory at the repository root.
3. Select Next.js and Node.js 22.
4. Keep the default Vercel Build Command. The `vercel-build` package script applies database migrations before `next build`.
5. Add the required environment variables from `docs/VERCEL-ENVIRONMENT-VARIABLES.md`.
6. Deploy a Preview first.

## 3. Configure providers and storage

Keep the existing `XAI_API_KEY` variable and put your Groq Console API key in its value. `XAI_MODEL` is optional and defaults to `openai/gpt-oss-120b`. SHAP sends requests to Groq; no environment-variable rename is required.

Add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for Cloudflare Workers AI FLUX.2 Klein 4B generation and reference-image editing. Audio routes use Cloudflare Workers AI as well.

Create and connect a **Private** Vercel Blob store. Configure optional Tavily and Resend variables only when needed.

## 4. Verify Vercel Queues

The project contains a push consumer in `app/api/queues/agent-run/route.ts` and trigger configuration in `vercel.json`. Verify that Vercel Queues is available and enabled for the project. Submit a small Preview mission and confirm that it is enqueued, consumed, persisted and completed. Test retries, cancellation, pause/resume and child-agent delegation.

## 5. Preview acceptance tests

1. Confirm the build log reports successful PostgreSQL migrations and schema verification.
2. Open `/health` and confirm the database reports connected.
3. Register a test user, log in, reload and log out.
4. Send a chat message and verify streaming plus message persistence.
5. Generate and edit an image; verify provider response, private Blob storage and media rows.
6. Create an agent with a small tool allowlist and launch a mission.
7. Test delegation, pause, resume, cancellation and duplicate queue deliveries.
8. Verify cross-workspace asset/conversation access is denied.
9. Review Vercel Function logs for database/provider/queue errors.

## 6. Promote to Production

Only promote after Preview checks pass. Set `APP_URL` to the canonical HTTPS URL, ensure all production secrets and Neon variables are configured, then deploy and repeat the essential smoke tests.

## Important limits

The current code does not make video/3D generation, full Sentinel policy evaluation/external dispatch, full-duplex real-time voice or enterprise-grade usage analytics live merely because interface surfaces exist. These require separate implementation and testing. Vercel Queues and private Blob must be validated in the connected project; environment-variable presence alone does not prove service operation.
