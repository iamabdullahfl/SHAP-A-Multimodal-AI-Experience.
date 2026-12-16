import "server-only";
import { serverEnv } from "@/lib/server/env";

export type ChatRole = "system" | "developer" | "user" | "assistant" | "tool";
export type ChatMessage = {
  role: ChatRole;
  content: string | Array<Record<string, unknown>> | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<Record<string, unknown>>;
};
export type ChatTool = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};
export type GroqInputItem = Record<string, unknown>;
export type GroqFunctionCall = {
  type: "function_call";
  id?: string;
  call_id: string;
  name: string;
  arguments: string;
};
export type GroqResponse = {
  id: string;
  model?: string;
  output: Array<Record<string, unknown>>;
  output_text?: string;
  status?: string;
  usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
};

export class ChatProviderError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status = 502, retryable = false) {
    super(message);
    this.name = "ChatProviderError";
    this.status = status;
    this.retryable = retryable;
  }
}

const baseUrl = serverEnv.chat.baseUrl || "https://api.groq.com/openai/v1";

export function chatApiReady() {
  return Boolean(serverEnv.chat.apiKey && serverEnv.chat.model && serverEnv.chat.protocol === "groq-responses");
}

function endpoint() {
  if (!serverEnv.chat.apiKey) throw new ChatProviderError("Add XAI_API_KEY in Vercel Environment Variables.", 503);
  if (serverEnv.chat.protocol !== "groq-responses") throw new ChatProviderError("SHAP's chat integration is configured for the Groq Responses API.", 503);
  return `${baseUrl}/responses`;
}

function headers(accept = "application/json") {
  return new Headers({
    Authorization: `Bearer ${serverEnv.chat.apiKey}`,
    "Content-Type": "application/json",
    Accept: accept,
  });
}

const GROQ_MAX_IMAGES_PER_REQUEST = 3;

/**
 * Groq's image limit applies to the complete request, not each message.
 * Older image attachments in conversation history can otherwise make later
 * turns exceed the model limit. Keep the newest three images, prioritising
 * the current turn, before serialising the transcript.
 */
function limitConversationImages(messages: ChatMessage[], maxImages = GROQ_MAX_IMAGES_PER_REQUEST): ChatMessage[] {
  let remaining = maxImages;
  const keep = new Set<string>();
  for (let messageIndex = messages.length - 1; messageIndex >= 0 && remaining > 0; messageIndex -= 1) {
    const content = messages[messageIndex].content;
    if (!Array.isArray(content)) continue;
    for (let partIndex = content.length - 1; partIndex >= 0 && remaining > 0; partIndex -= 1) {
      if (content[partIndex]?.type !== "image_url") continue;
      keep.add(`${messageIndex}:${partIndex}`);
      remaining -= 1;
    }
  }
  return messages.map((message, messageIndex) => {
    if (!Array.isArray(message.content)) return message;
    return {
      ...message,
      content: message.content.filter((part, partIndex) =>
        part.type !== "image_url" || keep.has(`${messageIndex}:${partIndex}`),
      ),
    };
  });
}

function normaliseInput(messages: ChatMessage[]): GroqInputItem[] {
  const boundedMessages = limitConversationImages(messages);
  const output: GroqInputItem[] = [];
  for (const message of boundedMessages) {
    if (message.role === "tool") {
      output.push({ type: "function_call_output", call_id: message.tool_call_id || "", output: String(message.content ?? "") });
      continue;
    }
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      if (typeof message.content === "string" && message.content) output.push({ role: "assistant", content: message.content });
      for (const call of message.tool_calls) {
        const fn = call.function && typeof call.function === "object" ? call.function as Record<string, unknown> : {};
        const callId = typeof call.id === "string" ? call.id : "";
        output.push({ type: "function_call", call_id: callId, name: String(fn.name || ""), arguments: String(fn.arguments || "{}") });
      }
      continue;
    }
    if (typeof message.content === "string" || message.content === null) {
      output.push({ role: message.role, content: message.content ?? "" });
      continue;
    }
    const parts: Array<Record<string, unknown>> = [];
    for (const part of message.content) {
      if (part.type === "text" && typeof part.text === "string") parts.push({ type: "input_text", text: part.text });
      else if (part.type === "image_url") {
        const imageUrl = (part.image_url as { url?: unknown } | undefined)?.url;
        if (typeof imageUrl === "string") parts.push({ type: "input_image", detail: "auto", image_url: imageUrl });
      }
    }
    output.push({ role: message.role, content: parts });
  }
  return output;
}

function groqTools(tools?: ChatTool[]) {
  return (tools || []).map((tool) => ({
    type: "function",
    name: tool.function.name,
    description: tool.function.description,
    parameters: tool.function.parameters,
  }));
}

function providerError(status: number, raw: string) {
  const retryable = status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
  let detail = "";
  try {
    const payload = JSON.parse(raw) as {
      error?: { message?: string; code?: string; type?: string } | string;
      message?: string;
      detail?: string;
      code?: string;
    };
    const nested = typeof payload.error === "string"
      ? payload.error
      : payload.error?.message || payload.error?.code || "";
    detail = nested || payload.message || payload.detail || payload.code || "";
  } catch { /* provider error body may not be JSON */ }
  const message = status === 401 || status === 403
    ? "Groq rejected the API key. Check the value stored in XAI_API_KEY in Vercel Environment Variables."
    : status === 402
      ? "The Groq account has insufficient credits or billing is not enabled. Check Groq Console billing and limits."
      : status === 429
        ? "The Groq API rate limit was reached. Wait briefly and retry."
        : status >= 500
          ? "Groq is temporarily unavailable. Retry shortly."
          : `Groq rejected the request (${status})${detail ? `: ${detail.slice(0, 260)}` : ". Check the selected model and request parameters."}`;
  return new ChatProviderError(message, status, retryable);
}

export async function createGroqResponse(input: {
  model?: string;
  inputItems: GroqInputItem[];
  tools?: ChatTool[];
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}) {
  if (!chatApiReady()) throw new ChatProviderError("Groq is not configured. Add XAI_API_KEY in Vercel Environment Variables; XAI_MODEL is optional and defaults to openai/gpt-oss-120b.", 503);
  const tools = groqTools(input.tools);
  const body = {
    model: input.model || serverEnv.chat.model,
    input: input.inputItems,
    ...(tools.length ? { tools, tool_choice: "auto", parallel_tool_calls: false } : {}),
    max_output_tokens: input.maxOutputTokens ?? serverEnv.chat.maxOutputTokens,
    ...(typeof input.temperature === "number" ? { temperature: input.temperature } : {}),
    // Groq's Responses API is stateless for follow-up turns; SHAP supplies the
    // complete transcript on every request. Do not send unsupported fields
    // such as `store` or `include`.
  };
  const response = await fetch(endpoint(), {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(body),
    signal: input.signal || AbortSignal.timeout(serverEnv.chat.timeoutMs),
    cache: "no-store",
  });
  if (!response.ok) throw providerError(response.status, await response.text().catch(() => ""));
  const result = await response.json().catch(() => null) as GroqResponse | null;
  if (!result || typeof result.id !== "string" || !Array.isArray(result.output)) {
    throw new ChatProviderError("Groq returned an unsupported Responses API payload.", 502);
  }
  return {
    ...result,
    outputText: typeof result.output_text === "string" ? result.output_text : extractOutputText(result.output),
    usage: result.usage ? {
      prompt_tokens: result.usage.input_tokens || 0,
      completion_tokens: result.usage.output_tokens || 0,
      total_tokens: result.usage.total_tokens || 0,
    } : null,
  };
}

function extractOutputText(output: Array<Record<string, unknown>>) {
  const chunks: string[] = [];
  for (const item of output) {
    if (item.type !== "message" || item.role !== "assistant" || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (part && typeof part === "object" && (part as Record<string, unknown>).type === "output_text") {
        const text = (part as Record<string, unknown>).text;
        if (typeof text === "string") chunks.push(text);
      }
    }
  }
  return chunks.join("");
}

function normaliseStreamEvent(event: Record<string, unknown>, model: string) {
  const type = String(event.type || "");
  if (type === "response.output_text.delta") {
    const delta = typeof event.delta === "string" ? event.delta : "";
    return delta ? `data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n` : "";
  }
  if (type === "response.completed") {
    const response = event.response as GroqResponse | undefined;
    const usage = response?.usage;
    const payload = usage ? { prompt_tokens: usage.input_tokens || 0, completion_tokens: usage.output_tokens || 0, total_tokens: usage.total_tokens || 0 } : undefined;
    const usageEvent = payload ? `data: ${JSON.stringify({ model: response?.model || model, usage: payload, choices: [] })}\n\n` : "";
    return `${usageEvent}data: [DONE]\n\n`;
  }
  if (type === "response.failed" || type === "error" || type === "response.incomplete") {
    const error = event.error as { message?: string } | undefined;
    const message = error?.message || "Groq did not complete the response.";
    return `data: ${JSON.stringify({ error: { message } })}\n\n`;
  }
  return "";
}

export async function streamChatCompletion(input: {
  model?: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  temperature?: number;
  maxTokens?: number;
  webSearch?: boolean;
}) {
  if (!chatApiReady()) throw new ChatProviderError("Groq is not configured. Add XAI_API_KEY in Vercel Environment Variables; XAI_MODEL is optional and defaults to openai/gpt-oss-120b.", 503);
  const containsImage = input.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part.type === "image_url"));
  // GPT-OSS is the default text model. Never send image payloads to it: Groq
  // requires a vision-capable model for multimodal content.
  const model = containsImage ? serverEnv.chat.visionModel : (input.model || serverEnv.chat.model);
  const useBrowserSearch = Boolean(input.webSearch && !containsImage && ["openai/gpt-oss-20b", "openai/gpt-oss-120b"].includes(model));
  const upstream = await fetch(useBrowserSearch ? `${baseUrl}/chat/completions` : endpoint(), {
    method: "POST",
    headers: headers(useBrowserSearch ? "application/json" : "text/event-stream"),
    body: JSON.stringify(useBrowserSearch ? {
      model,
      messages: input.messages.map((message) => ({ role: message.role, content: typeof message.content === "string" ? message.content : "" })),
      stream: false,
      max_completion_tokens: input.maxTokens ?? serverEnv.chat.maxOutputTokens,
      tool_choice: "required",
      tools: [{ type: "browser_search" }],
      reasoning_effort: "low",
    } : {
      model,
      input: normaliseInput(input.messages),
      stream: true,
      max_output_tokens: input.maxTokens ?? serverEnv.chat.maxOutputTokens,
      ...(typeof input.temperature === "number" ? { temperature: input.temperature } : {}),
    }),
    signal: input.signal || AbortSignal.timeout(serverEnv.chat.timeoutMs),
    cache: "no-store",
  });
  if (!upstream.ok) throw providerError(upstream.status || 502, await upstream.text().catch(() => ""));
  if (useBrowserSearch) {
    const result = await upstream.json().catch(() => null) as { choices?: Array<{ message?: { content?: unknown } }>; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } } | null;
    const answer = result?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) throw new ChatProviderError("Groq browser search returned no answer text.", 502);
    const frames = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`,
      ...(result?.usage ? [`data: ${JSON.stringify({ model, usage: result.usage, choices: [] })}\n\n`] : []),
      "data: [DONE]\n\n",
    ].join("");
    return new Response(frames, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform" } });
  }
  if (!upstream.body) throw new ChatProviderError("Groq returned an empty response stream.", 502);

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstream.body!.getReader();
      let buffer = "";
      let completed = false;
      const emit = (text: string) => { if (text) controller.enqueue(encoder.encode(text)); };
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.replaceAll("\r\n", "\n").split("\n\n");
          buffer = frames.pop() || "";
          for (const frame of frames) {
            const dataLine = frame.split("\n").find((line) => line.startsWith("data:"));
            if (!dataLine) continue;
            const raw = dataLine.slice(5).trim();
            if (!raw) continue;
            if (raw === "[DONE]") { emit("data: [DONE]\n\n"); completed = true; continue; }
            try {
              const event = JSON.parse(raw) as Record<string, unknown>;
              if (useBrowserSearch) {
                const choices = event.choices as Array<{ delta?: { content?: string }; finish_reason?: string }> | undefined;
                const delta = choices?.[0]?.delta?.content;
                if (typeof delta === "string" && delta) emit(`data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`);
                const usage = event.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
                if (usage) emit(`data: ${JSON.stringify({ model, usage, choices: [] })}\n\n`);
                if (choices?.[0]?.finish_reason) { emit("data: [DONE]\n\n"); completed = true; }
                if (event.error) { emit(`data: ${JSON.stringify({ error: event.error })}\n\n`); completed = true; }
              } else {
                const normalised = normaliseStreamEvent(event, model);
                emit(normalised);
                if (event.type === "response.completed") completed = true;
                if (event.type === "response.failed" || event.type === "error" || event.type === "response.incomplete") completed = true;
              }
            } catch { /* Ignore non-JSON keep-alive frames. */ }
          }
        }
        const tail = buffer.trim();
        if (tail.startsWith("data:")) {
          try {
            const rawTail = tail.slice(5).trim();
            if (rawTail === "[DONE]") { emit("data: [DONE]\n\n"); completed = true; }
            else {
              const event = JSON.parse(rawTail) as Record<string, unknown>;
              if (useBrowserSearch) {
                const choices = event.choices as Array<{ delta?: { content?: string }; finish_reason?: string }> | undefined;
                const delta = choices?.[0]?.delta?.content;
                if (typeof delta === "string" && delta) emit(`data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\n\n`);
                if (choices?.[0]?.finish_reason) { emit("data: [DONE]\n\n"); completed = true; }
              } else {
                const normalised = normaliseStreamEvent(event, model);
                emit(normalised);
                if (event.type === "response.completed") completed = true;
              }
            }
          } catch { /* incomplete final SSE frame */ }
        }
        if (!completed) emit(`data: ${JSON.stringify({ error: { message: "Groq's response stream ended before completion." } })}\n\n`);
      } catch {
        emit(`data: ${JSON.stringify({ error: { message: "The Groq stream was interrupted." } })}\n\n`);
      } finally {
        await reader.cancel().catch(() => undefined);
        controller.close();
      }
    },
    async cancel() { await upstream.body?.cancel().catch(() => undefined); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
