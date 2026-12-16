import { handleCallback } from "@vercel/queue";
import { createNotification } from "@/lib/server/audit";
import { getSqlPool, sql } from "@/lib/server/db";
import { AgentRuntimeError, failAgentRunAfterDeliveryLimit, runAgentMission, type AgentRunMessage } from "@/lib/server/agents/engine";

export const runtime = "nodejs";
export const maxDuration = 300;

function isRunMessage(value: unknown): value is AgentRunMessage {
  if (!value || typeof value !== "object") return false;
  const body = value as Record<string, unknown>;
  return ["mission_id", "run_id", "workspace_id", "user_id"].every((key) => typeof body[key] === "string" && /^[0-9a-f-]{36}$/i.test(String(body[key])));
}

export const POST = handleCallback(async (message: unknown, metadata) => {
  if (!isRunMessage(message)) throw new AgentRuntimeError("Queue message payload is invalid.", false);
  try {
    await runAgentMission(message, metadata.deliveryCount);
    const pool = await getSqlPool();
    const terminal = await pool.request().input("runId", sql.UniqueIdentifier, message.run_id)
      .query<{ status: string; goal: string; agent_name: string }>(`SELECT TOP (1) r.status, m.goal, a.name AS agent_name
        FROM shap.mission_runs r INNER JOIN shap.missions m ON m.mission_id = r.mission_id
        INNER JOIN shap.agent_versions av ON av.agent_version_id = m.agent_version_id
        INNER JOIN shap.agents a ON a.agent_id = av.agent_id WHERE r.run_id = @runId;`);
    const status = terminal.recordset[0]?.status;
    if (["succeeded", "failed", "aborted"].includes(status || "")) {
      const succeeded = status === "succeeded";
      await createNotification({
        workspaceId: message.workspace_id,
        userId: message.user_id,
        eventType: `agent_mission_${status}`,
        title: succeeded ? "Agent mission completed" : status === "aborted" ? "Agent mission cancelled" : "Agent mission failed",
        body: `${terminal.recordset[0]?.agent_name || "Your agent"}: ${(terminal.recordset[0]?.goal || "Mission").slice(0, 600)}`,
        href: "/",
        sourceKey: `agent-run:${message.run_id}:${status}`,
      }).catch(() => undefined);
    }
  } catch (error) {
    if (metadata.deliveryCount >= 6) {
      // Poisoned deliveries are recorded as terminal in SQL before the message is acknowledged.
      // If PostgreSQL itself is unavailable, Vercel will still stop after the configured delivery cap;
      // the resulting queued row must be inspected during operations recovery.
      await failAgentRunAfterDeliveryLimit(message, error);
      return;
    }
    throw error;
  }
}, {
  visibilityTimeoutSeconds: 600,
  retry: (error, metadata) => {
    if (error instanceof AgentRuntimeError && !error.retryable) return { acknowledge: true };
    if (metadata.deliveryCount >= 6) return { acknowledge: true };
    return { afterSeconds: Math.min(300, 5 * (2 ** Math.max(0, metadata.deliveryCount - 1))) };
  },
});
