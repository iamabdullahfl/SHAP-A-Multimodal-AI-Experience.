# SHAP direct voice input

The chat composer includes browser microphone recording. Select **Record voice**, speak, then select **Stop recording**. SHAP sends the captured WebM audio to the existing authenticated `/api/v1/audio/transcriptions` endpoint, which uses Cloudflare Workers AI `@cf/deepgram/nova-3`.

The transcript is inserted into the message composer for review and editing; it is not sent automatically. Press Send to submit it through the normal Groq chat workflow and preserve conversation history. Existing typed chat and image attachments are unchanged.

## Requirements and limits

- The site must be served over HTTPS (Vercel deployments already are).
- The user must grant microphone permission in the browser.
- `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` must be configured.
- The `@cf/deepgram/nova-3` audio model must be active in the SHAP model catalog.
- Audio is limited to 4 MB per recording by the current Vercel request route.
- Chat voice input is transient (`persist=false`): the source recording is not saved to Blob or the Library. Studio transcription retains its existing durable-save behavior.
- The transcript is editable before submission.

No additional environment variable or paid provider is introduced.
