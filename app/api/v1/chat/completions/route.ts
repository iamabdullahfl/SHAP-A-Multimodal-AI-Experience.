import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { logDatabaseError } from "@/lib/server/db-diagnostics";
import { serverEnv } from "@/lib/server/env";
import { chatApiReady, ChatProviderError, streamChatCompletion } from "@/lib/server/providers/chat";
import { ensureChatModelRegistered } from "@/lib/server/providers/catalog";
import { getPrivateObject } from "@/lib/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const encoder = new TextEncoder();
const MAX_MESSAGE_CHARS = 32_000;
const MAX_HISTORY_MESSAGES = 32;

type IncomingMessage = { role?: unknown; content?: unknown };
type ChatBody = {
  conversation_id?: unknown;
  model?: unknown;
  messages?: unknown;
  stream?: unknown;
  regenerate?: unknown;
  attachments?: unknown;
};

type StoredMessage = { role: "user" | "assistant"; content: string };

function jsonError(message: string, code: string, status: number) {
  return NextResponse.json({ message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

function sse(data: unknown) {
  return `data: ${JSON.stringify(data)}\n\n`;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function safeModelKey(value: unknown) {
  if (typeof value !== "string") return "workspace-default";
  if (value === "workspace-default" || value === "chat-api") return value;
  return /^[a-zA-Z0-9._:-]{1,150}$/.test(value) ? value : "workspace-default";
}

async function updateRun(requestId: string, messageId: string, status: "succeeded" | "failed" | "cancelled", content: string) {
  const pool = await getSqlPool();
  await pool.request()
    .input("requestId", sql.UniqueIdentifier, requestId)
    .input("messageId", sql.UniqueIdentifier, messageId)
    .input("status", sql.VarChar(20), status)
    .input("content", sql.NVarChar(sql.MAX), content)
    .query(`UPDATE shap.messages SET content = @content, status = CASE WHEN @status = 'succeeded' THEN 'complete' ELSE 'failed' END
      WHERE message_id = @messageId;
      UPDATE shap.model_requests SET status = @status WHERE request_id = @requestId;`);
}

export async function POST(request: NextRequest) {
  let body: ChatBody;
  try { body = await request.json() as ChatBody; }
  catch { return jsonError("Provide a valid JSON request.", "INVALID_JSON", 400); }

  const session = await getCurrentSession().catch(() => null);
  if (!session) return jsonError("Sign in to start a conversation.", "UNAUTHENTICATED", 401);

  if (!isUuid(body.conversation_id)) return jsonError("Select a valid conversation before sending a message.", "INVALID_CONVERSATION", 400);
  if (!Array.isArray(body.messages) || body.messages.length === 0) return jsonError("A user message is required.", "MESSAGE_REQUIRED", 400);

  const incoming = body.messages[body.messages.length - 1] as IncomingMessage;
  if (incoming?.role !== "user" || typeof incoming.content !== "string") return jsonError("The final message must contain user text.", "INVALID_MESSAGE", 400);
  const userText = incoming.content.trim();
  if (!userText || userText.length > MAX_MESSAGE_CHARS) return jsonError(`Message must contain 1–${MAX_MESSAGE_CHARS.toLocaleString()} characters.`, "INVALID_MESSAGE_LENGTH", 400);
  if (Array.isArray(body.attachments) && body.attachments.length > 3) {
    return jsonError("This Groq vision model accepts up to 3 images per message. Please remove an image and try again.", "TOO_MANY_IMAGES", 400);
  }
  const attachmentIds = Array.isArray(body.attachments) ? body.attachments.filter((item): item is string => typeof item === "string" && /^[0-9a-f-]{36}$/i.test(item)) : [];
  if (Array.isArray(body.attachments) && body.attachments.length !== attachmentIds.length) return jsonError("One or more attachment IDs are invalid.", "INVALID_ATTACHMENT", 400);

  if (!chatApiReady()) return jsonError("Chat is not configured. Add XAI_API_KEY in Vercel Project Settings → Environment Variables. XAI_MODEL is optional and defaults to openai/gpt-oss-120b.", "PROVIDER_NOT_CONFIGURED", 503);

  const modelSelection = safeModelKey(body.model);
  const pool = await getSqlPool().catch(() => null);
  if (!pool) return jsonError("Neon PostgreSQL is unavailable. Check DATABASE_URL and database connectivity.", "DATABASE_UNAVAILABLE", 503);

  const conversation = await pool.request()
    .input("conversationId", sql.UniqueIdentifier, body.conversation_id)
    .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
    .input("userId", sql.UniqueIdentifier, session.user.user_id)
    .query<{ conversation_id: string; title: string; default_model_id: string | null }>(`SELECT TOP (1) conversation_id, title, default_model_id
      FROM shap.conversations
      WHERE conversation_id = @conversationId AND workspace_id = @workspaceId AND archived_at IS NULL
        AND (created_by_user_id = @userId OR visibility = 'workspace');`);
  if (!conversation.recordset[0]) return jsonError("Conversation not found or access denied.", "CONVERSATION_NOT_FOUND", 404);

  let registeredModel: { model_id: string; model_key: string };
  try { registeredModel = await ensureChatModelRegistered(); }
  catch (cause) { return jsonError(cause instanceof Error ? cause.message : "The configured chat model could not be registered.", "MODEL_REGISTRATION_FAILED", 503); }
  const selectedModelKey = modelSelection === "workspace-default" || modelSelection === "chat-api" ? serverEnv.chat.model : modelSelection;
  if (selectedModelKey !== registeredModel.model_key) {
    return jsonError("This deployment routes chat through the configured Groq model. Select Workspace default or the configured Groq model.", "MODEL_NOT_CONFIGURED", 400);
  }
  const model = { ...registeredModel, display_name: registeredModel.model_key, provider_code: "groq" };

  if (attachmentIds.length) {
    const attachmentRequest = pool.request().input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id);
    attachmentIds.forEach((id, index) => attachmentRequest.input(`asset${index}`, sql.UniqueIdentifier, id));
    const attachmentRows = await attachmentRequest.query<{ asset_id: string; mime_type: string; byte_size: number }>(`SELECT asset_id, mime_type, byte_size FROM shap.assets
      WHERE workspace_id = @workspaceId AND status = 'ready' AND mime_type IN ('image/png','image/jpeg','image/webp','image/gif')
        AND asset_id IN (${attachmentIds.map((_, index) => `@asset${index}`).join(",")});`);
    if (attachmentRows.recordset.length !== attachmentIds.length) return jsonError("One or more attachments are missing, unsupported, or belong to another workspace.", "ATTACHMENT_NOT_FOUND", 404);
    if (attachmentRows.recordset.some((item) => Number(item.byte_size) > 5 * 1024 * 1024)) return jsonError("Chat image attachments must be 5 MB or smaller.", "ATTACHMENT_TOO_LARGE", 413);
  }

  const userMessageId = randomUUID();
  const assistantMessageId = randomUUID();
  const requestId = randomUUID();
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    await new sql.Request(transaction).input("conversationId", sql.UniqueIdentifier, body.conversation_id)
      .query("SELECT conversation_id FROM shap.conversations WHERE conversation_id = @conversationId FOR UPDATE;");
    const sequenceResult = await new sql.Request(transaction)
      .input("conversationId", sql.UniqueIdentifier, body.conversation_id)
      .query<{ next_sequence: number }>(`SELECT COALESCE(MAX(sequence_no), 0) + 1 AS next_sequence
        FROM shap.messages WHERE conversation_id = @conversationId;`);
    const regenerate = body.regenerate === true;
    const nextSequence = Number(sequenceResult.recordset[0]?.next_sequence ?? 1);
    const userSequence = nextSequence;
    const assistantSequence = regenerate ? nextSequence : nextSequence + 1;
    const insertRequest = new sql.Request(transaction)
      .input("assistantMessageId", sql.UniqueIdentifier, assistantMessageId)
      .input("conversationId", sql.UniqueIdentifier, body.conversation_id)
      .input("assistantSequence", sql.BigInt, assistantSequence)
      .input("requestId", sql.UniqueIdentifier, requestId)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("modelId", sql.UniqueIdentifier, model.model_id)
      .input("modelKey", sql.VarChar(150), model.model_key);
    if (regenerate) {
      await insertRequest.query(`UPDATE shap.messages SET status = 'failed'
          WHERE conversation_id = @conversationId AND role = 'assistant' AND status = 'complete'
            AND sequence_no > (SELECT ISNULL(MAX(sequence_no), 0) FROM shap.messages WHERE conversation_id = @conversationId AND role = 'user');
        INSERT INTO shap.messages (message_id, conversation_id, sequence_no, role, content, status)
          VALUES (@assistantMessageId, @conversationId, @assistantSequence, 'assistant', N'', 'streaming');
        INSERT INTO shap.model_requests (request_id, workspace_id, model_id, message_id, parameters, status)
          VALUES (@requestId, @workspaceId, @modelId, @assistantMessageId,
            json_build_object('model', CAST(@modelKey AS text), 'transport', 'server-streamed')::text, 'streaming');`);
    } else {
      await insertRequest
        .input("userMessageId", sql.UniqueIdentifier, userMessageId)
        .input("userId", sql.UniqueIdentifier, session.user.user_id)
        .input("userText", sql.NVarChar(sql.MAX), userText)
        .input("userSequence", sql.BigInt, userSequence)
        .query(`INSERT INTO shap.messages (message_id, conversation_id, author_user_id, sequence_no, role, content, status)
          VALUES (@userMessageId, @conversationId, @userId, @userSequence, 'user', @userText, 'complete');
        INSERT INTO shap.messages (message_id, conversation_id, sequence_no, role, content, status)
          VALUES (@assistantMessageId, @conversationId, @assistantSequence, 'assistant', N'', 'streaming');
        INSERT INTO shap.model_requests (request_id, workspace_id, model_id, message_id, parameters, status)
          VALUES (@requestId, @workspaceId, @modelId, @assistantMessageId,
            json_build_object('model', CAST(@modelKey AS text), 'transport', 'server-streamed')::text, 'streaming');
        UPDATE shap.conversations SET title = CASE WHEN title = N'New conversation' THEN LEFT(@userText, 72) ELSE title END
          WHERE conversation_id = @conversationId;`);
      for (let index = 0; index < attachmentIds.length; index += 1) {
        await new sql.Request(transaction)
          .input("messageId", sql.UniqueIdentifier, userMessageId)
          .input("assetId", sql.UniqueIdentifier, attachmentIds[index])
          .input("ordinal", sql.Int, index)
          .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
          .query(`INSERT INTO shap.message_attachments (message_id, asset_id, ordinal, context_mode)
            SELECT @messageId, a.asset_id, @ordinal, 'include' FROM shap.assets a
            WHERE a.asset_id = @assetId AND a.workspace_id = @workspaceId AND a.status = 'ready'
              AND a.mime_type IN ('image/png','image/jpeg','image/webp','image/gif');`);
      }
    }
    await transaction.commit();
  } catch (error) {
    logDatabaseError("POST /api/v1/chat/completions message persistence", error);
    await transaction.rollback().catch((rollbackError) => {
      logDatabaseError("POST /api/v1/chat/completions transaction rollback", rollbackError);
    });
    return jsonError("The message could not be saved. Check the PostgreSQL schema and migration state.", "MESSAGE_PERSIST_FAILED", 503);
  }

  let contents: Array<{ role: "user" | "assistant"; content: string | Array<Record<string, unknown>> }>;
  try {
    const historyResult = await pool.request()
      .input("conversationId", sql.UniqueIdentifier, body.conversation_id)
      .input("maxHistory", sql.Int, MAX_HISTORY_MESSAGES)
      .query<StoredMessage & { message_id: string }>(`SELECT TOP (@maxHistory) message_id, role, content FROM shap.messages
        WHERE conversation_id = @conversationId AND status = 'complete' AND role IN ('user','assistant')
        ORDER BY sequence_no DESC;`);
    const history = historyResult.recordset.reverse();
    const attachmentRequest = pool.request().input("conversationId", sql.UniqueIdentifier, body.conversation_id);
    history.forEach((message, index) => attachmentRequest.input(`message${index}`, sql.UniqueIdentifier, message.message_id));
    const attachmentRows = history.length ? await attachmentRequest.query<{ message_id: string; asset_id: string; storage_key: string; mime_type: string; byte_size: number }>(`SELECT ma.message_id, a.asset_id, a.storage_key, a.mime_type, a.byte_size
        FROM shap.message_attachments ma
        INNER JOIN shap.messages m ON m.message_id = ma.message_id
        INNER JOIN shap.assets a ON a.asset_id = ma.asset_id
        WHERE m.conversation_id = @conversationId AND m.status = 'complete' AND a.status = 'ready'
          AND a.mime_type IN ('image/png','image/jpeg','image/webp','image/gif')
          AND ma.message_id IN (${history.map((_, index) => `@message${index}`).join(",")})
        ORDER BY m.sequence_no, ma.ordinal;`) : { recordset: [] };
    const attachmentsByMessage = new Map<string, Array<{ mimeType: string; data: string }>>();
    // Only hydrate the newest three image attachments from the transcript.
    // Older images remain stored and visible in history, but are not resent
    // to Groq on every subsequent turn.
    for (const attachment of attachmentRows.recordset.slice(-3)) {
      if (Number(attachment.byte_size) > 5 * 1024 * 1024) continue;
      const stored = await getPrivateObject(attachment.storage_key);
      const list = attachmentsByMessage.get(attachment.message_id) ?? [];
      list.push({ mimeType: attachment.mime_type, data: Buffer.from(stored.bytes).toString("base64") });
      attachmentsByMessage.set(attachment.message_id, list);
    }
    contents = history.map((message) => {
      const attachments = attachmentsByMessage.get(message.message_id) ?? [];
      return {
        role: message.role === "assistant" ? "assistant" as const : "user" as const,
        content: attachments.length ? [
          { type: "text", text: message.content },
          ...attachments.map((attachment) => ({ type: "image_url", image_url: { url: `data:${attachment.mimeType};base64,${attachment.data}` } })),
        ] : message.content,
      };
    });
  } catch {
    await updateRun(requestId, assistantMessageId, "failed", "Conversation context could not be loaded.").catch(() => undefined);
    return jsonError("Conversation context could not be loaded from Neon PostgreSQL or private storage.", "CONTEXT_LOAD_FAILED", 503);
  }

  const startedAt = Date.now();
  let upstream: Response;
  try {
    upstream = await streamChatCompletion({
      model: model.model_key,
      messages: [
        { role: "system", content: "You are SHAP, a capable, accurate and thoughtful AI assistant. Be clear about uncertainty. For identity, historical, location, current-events, and other factual questions, use browser search when it is enabled and cite the sources returned by the search tool. If a name is ambiguous or sources do not establish an identity, say so and ask for context instead of guessing. Do not claim to have performed actions or accessed files, tools, or live data unless the relevant capability was actually used." },
        ...contents,
      ],
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(serverEnv.chat.timeoutMs)]),
      temperature: 0.7,
      maxTokens: serverEnv.chat.maxOutputTokens,
      webSearch: /\b(who is|who was|what is|what was|where is|when did|latest|current|today|news|recent|research|sources?|according to)\b/i.test(userText),
    });
  } catch (cause) {
    const providerError = cause instanceof ChatProviderError ? cause : null;
    const status = providerError?.status || 502;
    const safeMessage = providerError?.message || "The configured chat provider could not be reached.";
    await updateRun(requestId, assistantMessageId, request.signal.aborted ? "cancelled" : "failed", safeMessage).catch(() => undefined);
    return jsonError(safeMessage, status === 503 ? "PROVIDER_NOT_CONFIGURED" : "PROVIDER_REQUEST_FAILED", status >= 400 && status < 600 ? status : 502);
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstream.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullText = "";
      let finished = false;
      let providerUsage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null = null;
      const emit = (payload: unknown) => controller.enqueue(encoder.encode(sse(payload)));
      try {
        while (true) {
          if (request.signal.aborted) throw new DOMException("Request cancelled", "AbortError");
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.replaceAll("\r\n", "\n").split("\n\n");
          buffer = events.pop() ?? "";
          for (const event of events) {
            const data = event.split("\n").find((line) => line.startsWith("data:"))?.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            let payload: { choices?: Array<{ delta?: { content?: string | Array<{ type?: string; text?: string }> } }>; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }; error?: { message?: string } };
            try { payload = JSON.parse(data); } catch { continue; }
            if (payload.error) throw new Error("The chat provider returned an error event.");
            if (payload.usage) providerUsage = payload.usage;
            const content = payload.choices?.[0]?.delta?.content;
            const delta = typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => part.text || "").join("") : "";
            if (delta) {
              fullText += delta;
              emit({ delta });
            }
          }
        }
        const trailing = buffer.trim();
        if (trailing.startsWith("data:")) {
          const data = trailing.slice(5).trim();
          if (data && data !== "[DONE]") {
            try {
              const payload = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
              if (payload.usage) providerUsage = payload.usage;
              const delta = payload.choices?.[0]?.delta?.content;
              if (typeof delta === "string" && delta) { fullText += delta; emit({ delta }); }
            } catch { /* trailing incomplete event */ }
          }
        }
        if (!fullText.trim()) throw new Error("The model returned no visible text.");
        await updateRun(requestId, assistantMessageId, "succeeded", fullText);
        if (providerUsage) {
          await pool.request()
            .input("requestId", sql.UniqueIdentifier, requestId)
            .input("inputTokens", sql.BigInt, providerUsage.prompt_tokens || 0)
            .input("outputTokens", sql.BigInt, providerUsage.completion_tokens || 0)
            .input("durationMs", sql.Int, Math.min(2_147_483_647, Date.now() - startedAt))
            .query(`INSERT INTO shap.model_usage (request_id, input_tokens, output_tokens, duration_ms)
              VALUES (@requestId, @inputTokens, @outputTokens, @durationMs)
              ON CONFLICT (request_id) DO UPDATE SET input_tokens = EXCLUDED.input_tokens,
                output_tokens = EXCLUDED.output_tokens, duration_ms = EXCLUDED.duration_ms;`);
        }
        finished = true;
        emit({ done: true, request_id: requestId, model: model.model_key });
      } catch (error) {
        const cancelled = error instanceof DOMException && error.name === "AbortError";
        const message = cancelled ? "Generation cancelled." : "Generation ended before a complete response was received.";
        await updateRun(requestId, assistantMessageId, cancelled ? "cancelled" : "failed", fullText || message).catch(() => undefined);
        emit({ error: message, code: cancelled ? "GENERATION_CANCELLED" : "GENERATION_INTERRUPTED" });
      } finally {
        if (!finished) await reader.cancel().catch(() => undefined);
        emit({ done: true });
        controller.close();
      }
    },
    cancel() {
      // The incoming request's abort signal is also passed to the provider fetch.
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-SHAP-Request-ID": requestId,
    },
  });
}
