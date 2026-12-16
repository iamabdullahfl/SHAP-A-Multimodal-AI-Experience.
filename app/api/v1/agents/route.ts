import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { getSqlPool, sql } from "@/lib/server/db";
import { ensureChatModelRegistered } from "@/lib/server/providers/catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOOL_CODES = new Set([
  "search_workspace_assets",
  "search_workspace_conversations",
  "create_workspace_document",
  "search_web",
  "generate_image",
  "delegate_agent",
  "get_delegated_results",
]);

function fail(message: string, code: string, status = 400) {
  return NextResponse.json({ message, code }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in to view workspace agents.", "UNAUTHENTICATED", 401);
  try {
    const pool = await getSqlPool();
    const result = await pool.request()
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query<{ agent_id: string; name: string; description: string | null; status: string; created_at: Date;
        agent_version_id: string | null; instructions: string | null; version_no: number | null; configuration: string | null;
        model_key: string | null; model_name: string | null }>(`SELECT a.agent_id, a.name, a.description, a.status, a.created_at,
          v.agent_version_id, v.system_prompt AS instructions, v.version_no, v.configuration, m.model_key, m.display_name AS model_name
        FROM shap.agents a
        OUTER APPLY (SELECT TOP (1) av.* FROM shap.agent_versions av WHERE av.agent_id = a.agent_id ORDER BY av.version_no DESC) v
        LEFT JOIN shap.models m ON m.model_id = v.model_id
        WHERE a.workspace_id = @workspaceId AND a.archived_at IS NULL
        ORDER BY a.created_at DESC;`);
    const agentIds = result.recordset.map((row) => row.agent_version_id).filter((id): id is string => typeof id === "string" && id.length > 0);
    const toolMap = new Map<string, string[]>();
    if (agentIds.length) {
      const toolRequest = pool.request();
      agentIds.forEach((id, index) => toolRequest.input(`version${index}`, sql.UniqueIdentifier, id));
      const tools = await toolRequest.query<{ agent_version_id: string; code: string }>(`SELECT at.agent_version_id, t.code FROM shap.agent_tools at
        INNER JOIN shap.tools t ON t.tool_id = at.tool_id WHERE at.agent_version_id IN (${agentIds.map((_, index) => `@version${index}`).join(",")});`);
      for (const item of tools.recordset) toolMap.set(item.agent_version_id, [...(toolMap.get(item.agent_version_id) || []), item.code]);
    }
    const items = result.recordset.map((row) => {
      let configuration: Record<string, unknown> = {};
      try { configuration = row.configuration ? JSON.parse(row.configuration) : {}; } catch { configuration = {}; }
      return { ...row, configuration, tools: row.agent_version_id ? toolMap.get(row.agent_version_id) || [] : [] };
    });
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Workspace agents could not be loaded. Verify that the automatic PostgreSQL agent-runtime migrations completed successfully.", "AGENTS_UNAVAILABLE", 503);
  }
}

export async function POST(request: NextRequest) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("Sign in before creating an agent.", "UNAUTHENTICATED", 401);
  let body: { name?: unknown; description?: unknown; instructions?: unknown; model?: unknown; tools?: unknown; max_iterations?: unknown; max_tool_calls?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return fail("Provide a valid JSON request.", "INVALID_JSON"); }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const instructions = typeof body.instructions === "string" ? body.instructions.trim() : "";
  const modelChoice = typeof body.model === "string" ? body.model : "workspace-default";
  const requestedTools = Array.isArray(body.tools) ? body.tools.filter((item): item is string => typeof item === "string" && TOOL_CODES.has(item)) : [];
  const tools = requestedTools.includes("delegate_agent") && !requestedTools.includes("get_delegated_results")
    ? [...requestedTools, "get_delegated_results"]
    : [...requestedTools];
  if (!name || name.length > 200) return fail("Agent names must contain 1–200 characters.", "INVALID_AGENT_NAME");
  if (description.length > 2000) return fail("Agent descriptions must be 2,000 characters or fewer.", "INVALID_AGENT_DESCRIPTION");
  if (!instructions || instructions.length > 30_000) return fail("Agent instructions must contain 1–30,000 characters.", "INVALID_AGENT_INSTRUCTIONS");
  if (Array.isArray(body.tools) && requestedTools.length !== new Set(body.tools).size) return fail("One or more selected tools are unknown or duplicated.", "INVALID_AGENT_TOOLS");
  if (!tools.length) return fail("Select at least one tool so the agent has a defined capability set.", "AGENT_TOOLS_REQUIRED");
  if (modelChoice !== "workspace-default" && modelChoice !== "chat-api") return fail("This deployment uses the model configured through XAI_MODEL. Select Workspace default or Groq.", "MODEL_NOT_SUPPORTED", 400);

  const pool = await getSqlPool().catch(() => null);
  if (!pool) return fail("Neon PostgreSQL is unavailable. Check the database configuration.", "DATABASE_UNAVAILABLE", 503);
  let model: { model_id: string; model_key: string };
  try { model = await ensureChatModelRegistered(); }
  catch (cause) { return fail(cause instanceof Error ? cause.message : "Configure XAI_MODEL before creating agents.", "AGENT_MODEL_UNAVAILABLE", 503); }

  // Verify every selected tool exists and is enabled in the applied PostgreSQL migration.
  const toolRequest = pool.request();
  tools.forEach((tool, index) => toolRequest.input(`tool${index}`, sql.VarChar(100), tool));
  let toolRows: Array<{ tool_id: string; code: string; is_write: boolean }>;
  try {
    const toolResult = await toolRequest.query<{ tool_id: string; code: string; is_write: boolean }>(`SELECT tool_id, code, is_write FROM shap.tools
      WHERE is_active = TRUE AND code IN (${tools.map((_, index) => `@tool${index}`).join(",")});`);
    toolRows = toolResult.recordset;
  } catch {
    return fail("Agent tools are not installed. Redeploy to apply SHAP’s automatic PostgreSQL migrations, including the agent runtime schema.", "AGENT_TOOL_MIGRATION_REQUIRED", 503);
  }
  if (toolRows.length !== tools.length) return fail("Some selected tools are not installed or disabled. Apply the latest agent runtime migration.", "AGENT_TOOL_MIGRATION_REQUIRED", 503);

  const agentId = randomUUID();
  const versionId = randomUUID();
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    await new sql.Request(transaction)
      .input("agentId", sql.UniqueIdentifier, agentId)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("userId", sql.UniqueIdentifier, session.user.user_id)
      .input("name", sql.NVarChar(200), name)
      .input("description", sql.NVarChar(2000), description || null)
      .query(`INSERT INTO shap.agents (agent_id, workspace_id, created_by_user_id, name, description, status)
        VALUES (@agentId, @workspaceId, @userId, @name, @description, 'active');`);
    await new sql.Request(transaction)
      .input("versionId", sql.UniqueIdentifier, versionId)
      .input("agentId", sql.UniqueIdentifier, agentId)
      .input("modelId", sql.UniqueIdentifier, model.model_id)
      .input("instructions", sql.NVarChar(sql.MAX), instructions)
      .input("configuration", sql.NVarChar(sql.MAX), JSON.stringify({
        requested_tools: tools,
        tool_execution_enabled: true,
        max_iterations: Math.max(1, Math.min(8, Number(body.max_iterations) || 6)),
        max_tool_calls: Math.max(1, Math.min(16, Number(body.max_tool_calls) || 12)),
        runtime: "vercel-queues",
      }))
      .query(`INSERT INTO shap.agent_versions (agent_version_id, agent_id, model_id, version_no, system_prompt, configuration, published_at)
        VALUES (@versionId, @agentId, @modelId, 1, @instructions, @configuration, SYSUTCDATETIME());`);
    for (const tool of toolRows) {
      await new sql.Request(transaction)
        .input("versionId", sql.UniqueIdentifier, versionId)
        .input("toolId", sql.UniqueIdentifier, tool.tool_id)
        .input("allowWrite", sql.Bit, tool.is_write)
        .input("limits", sql.NVarChar(sql.MAX), JSON.stringify({ per_mission: Math.max(1, Math.min(16, Number(body.max_tool_calls) || 12)) }))
        .query(`INSERT INTO shap.agent_tools (agent_version_id, tool_id, allow_write, limits)
          VALUES (@versionId, @toolId, @allowWrite, @limits);`);
    }
    await transaction.commit();
    return NextResponse.json({ agent_id: agentId, agent_version_id: versionId, name, status: "active", model_key: model.model_key, tools, tool_execution_enabled: true }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    await transaction.rollback().catch(() => undefined);
    const duplicate = cause instanceof Error && /UQ_agents_ws_name|duplicate key/i.test(cause.message);
    return fail(duplicate ? "An agent with this name already exists in the workspace." : "The agent definition could not be saved.", duplicate ? "AGENT_NAME_EXISTS" : "AGENT_CREATE_FAILED", duplicate ? 409 : 503);
  }
}
