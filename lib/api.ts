function userFacingApiMessage(message: string) {
  return /(api.?key|credential|environment variable|not configured|configuration required|provider.{0,30}(required|not configured|connect)|connection.{0,30}(required|not configured)|connect.{0,30}(api|provider|storage)|storage.{0,30}not configured)/i.test(message)
    ? "This feature is temporarily unavailable. Please try again later."
    : message;
}

export class ApiRequestError extends Error {
  status?: number;
  code?: string;
  requestId?: string;

  constructor(message: string, status?: number, code?: string, requestId?: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

/** SHAP is a same-origin Next.js application. Secrets and provider calls stay on the server. */
export function apiConfigured() {
  return true;
}

export function apiBaseUrl() {
  return "";
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!path.startsWith("/")) throw new Error("SHAP API paths must be absolute same-origin paths.");
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("Accept", "application/json");

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new Error("Could not reach the SHAP application API. Check the current deployment and try again.");
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    let requestId: string | undefined;
    try {
      const body = await response.json();
      message = body.detail || body.message || message;
      code = body.code;
      requestId = body.request_id;
    } catch { /* non-JSON error response */ }
    throw new ApiRequestError(userFacingApiMessage(message), response.status, code, requestId);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function streamChat(
  payload: Record<string, unknown>,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
) {
  let response: Response;
  try {
    response = await fetch("/api/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      credentials: "same-origin",
      body: JSON.stringify({ ...payload, stream: true }),
      signal,
    });
  } catch {
    throw new Error("The SHAP application API could not be reached.");
  }
  if (!response.ok || !response.body) {
    let message = `Chat request failed (${response.status})`;
    try { const body = await response.json(); message = body.detail || body.message || message; } catch { /* ignore */ }
    throw new ApiRequestError(userFacingApiMessage(message), response.status);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() || "";
    for (const event of events) {
      const dataLine = event.split("\n").find((line) => line.startsWith("data:"));
      if (!dataLine) continue;
      const data = dataLine.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const parsed = JSON.parse(data);
        if (typeof parsed.error === "string") throw new Error(userFacingApiMessage(parsed.error));
        const delta = parsed.choices?.[0]?.delta?.content ?? parsed.delta ?? "";
        if (typeof delta === "string" && delta) onDelta(delta);
      } catch (error) {
        if (error instanceof Error && error.message !== "Unexpected end of JSON input") throw error;
        // Ignore malformed keep-alive events; stream errors are handled by the route.
      }
    }
  }
}
