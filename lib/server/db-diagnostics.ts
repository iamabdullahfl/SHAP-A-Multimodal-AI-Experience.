type DatabaseErrorShape = Error & {
  code?: unknown; severity?: unknown; schema?: unknown; table?: unknown;
  column?: unknown; constraint?: unknown;
};

function safeField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.slice(0, 160);
}

export function logDatabaseError(operation: string, error: unknown) {
  const err = error && typeof error === "object" ? error as DatabaseErrorShape : undefined;
  const rawMessage = error instanceof Error ? error.message : String(error);
  const message = rawMessage
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED_EMAIL]")
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .slice(0, 500);

  console.error("[SHAP database] Request failed", {
    operation,
    code: safeField(err?.code),
    severity: safeField(err?.severity),
    schema: safeField(err?.schema),
    table: safeField(err?.table),
    column: safeField(err?.column),
    constraint: safeField(err?.constraint),
    message,
  });
}
