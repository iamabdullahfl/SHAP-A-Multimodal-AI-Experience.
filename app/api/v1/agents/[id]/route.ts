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

function fail(code: string, message: string, status: number) {
  return NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("UNAUTHENTICATED", "Sign in first.", 401);
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("INVALID_AGENT_ID", "Agent identifier is invalid.", 400);

  let body: { name?: unknown; description?: unknown; instructions?: unknown; model?: unknown; tools?: unknown; max_iterations?: unknown; max_tool_calls?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return fail("INVALID_JSON", "Provide a valid JSON request.", 400); }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const instructions = typeof body.instructions === "string" ? body.instructions.trim() : "";
  const modelChoice = typeof body.model === "string" ? body.model : "workspace-default";
  const requestedTools = Array.isArray(body.tools) ? body.tools.filter((item): item is string => typeof item === "string" && TOOL_CODES.has(item)) : [];
  const tools = requestedTools.includes("delegate_agent") && !requestedTools.includes("get_delegated_results")
    ? [...requestedTools, "get_delegated_results"]
    : [...requestedTools];
  if (!name || name.length > 200) return fail("INVALID_AGENT_NAME", "Agent names must contain 1–200 characters.", 400);
  if (description.length > 2000) return fail("INVALID_AGENT_DESCRIPTION", "Agent descriptions must be 2,000 characters or fewer.", 400);
  if (!instructions || instructions.length > 30_000) return fail("INVALID_AGENT_INSTRUCTIONS", "Agent instructions must contain 1–30,000 characters.", 400);
  if (!Array.isArray(body.tools) || requestedTools.length !== new Set(body.tools).size) return fail("INVALID_AGENT_TOOLS", "Provide a unique array of supported tools.", 400);
  if (!tools.length) return fail("AGENT_TOOLS_REQUIRED", "Select at least one tool.", 400);
  if (modelChoice !== "workspace-default" && modelChoice !== "chat-api") return fail("MODEL_NOT_SUPPORTED", "Select Workspace default or Groq.", 400);

  const pool = await getSqlPool().catch(() => null);
  if (!pool) return fail("DATABASE_UNAVAILABLE", "Neon PostgreSQL is unavailable.", 503);
  let model: { model_id: string; model_key: string };
  try { model = await ensureChatModelRegistered(); }
  catch (error) { return fail("AGENT_MODEL_UNAVAILABLE", error instanceof Error ? error.message : "XAI_API_KEY is not configured.", 503); }

  const toolRequest = pool.request();
  tools.forEach((tool, index) => toolRequest.input(`tool${index}`, sql.VarChar(100), tool));
  let toolRows: Array<{ tool_id: string; code: string; is_write: boolean }>;
  try {
    const installed = await toolRequest.query<{ tool_id: string; code: string; is_write: boolean }>(`SELECT tool_id, code, is_write FROM shap.tools
      WHERE is_active = TRUE AND code IN (${tools.map((_, index) => `@tool${index}`).join(",")});`);
    toolRows = installed.recordset;
  } catch { return fail("AGENT_TOOL_MIGRATION_REQUIRED", "Redeploy to apply SHAP’s automatic PostgreSQL migrations, including the agent runtime schema.", 503); }
  if (toolRows.length !== tools.length) return fail("AGENT_TOOL_MIGRATION_REQUIRED", "One or more selected tools are not installed.", 503);

  const versionId = randomUUID();
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const lockedAgent = await new sql.Request(transaction).input("agentId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query("SELECT agent_id FROM shap.agents WHERE agent_id = @agentId AND workspace_id = @workspaceId AND archived_at IS NULL AND status = 'active' FOR UPDATE;");
    const current = await new sql.Request(transaction)
      .input("agentId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query<{ next_version: number; found: number }>(`SELECT COALESCE(MAX(av.version_no), 0) + 1 AS next_version, COUNT(DISTINCT a.agent_id)::int AS found
        FROM shap.agents a LEFT JOIN shap.agent_versions av ON av.agent_id = a.agent_id
        WHERE a.agent_id = @agentId AND a.workspace_id = @workspaceId AND a.archived_at IS NULL AND a.status = 'active';`);
    const nextVersion = Number(current.recordset[0]?.next_version || 0);
    if (!lockedAgent.recordset.length || !current.recordset[0]?.found || !nextVersion) {
      await transaction.rollback();
      return fail("AGENT_NOT_FOUND", "Agent was not found or is archived in this workspace.", 404);
    }

    await new sql.Request(transaction)
      .input("agentId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .input("name", sql.NVarChar(200), name)
      .input("description", sql.NVarChar(2000), description || null)
      .query(`UPDATE shap.agents SET name = @name, description = @description
        WHERE agent_id = @agentId AND workspace_id = @workspaceId AND archived_at IS NULL;`);

    await new sql.Request(transaction)
      .input("versionId", sql.UniqueIdentifier, versionId)
      .input("agentId", sql.UniqueIdentifier, id)
      .input("modelId", sql.UniqueIdentifier, model.model_id)
      .input("versionNo", sql.Int, nextVersion)
      .input("instructions", sql.NVarChar(sql.MAX), instructions)
      .input("configuration", sql.NVarChar(sql.MAX), JSON.stringify({
        requested_tools: tools,
        tool_execution_enabled: true,
        max_iterations: Math.max(1, Math.min(8, Number(body.max_iterations) || 6)),
        max_tool_calls: Math.max(1, Math.min(16, Number(body.max_tool_calls) || 12)),
        runtime: "vercel-queues",
      }))
      .query(`INSERT INTO shap.agent_versions (agent_version_id, agent_id, model_id, version_no, system_prompt, configuration, published_at)
        VALUES (@versionId, @agentId, @modelId, @versionNo, @instructions, @configuration, SYSUTCDATETIME());`);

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
    return NextResponse.json({ agent_id: id, agent_version_id: versionId, version_no: nextVersion, name, description, instructions, tools, status: "active", model_key: model.model_key }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await transaction.rollback().catch(() => undefined);
    const duplicate = error instanceof Error && /UQ_agents_ws_name|duplicate key/i.test(error.message);
    return fail(duplicate ? "AGENT_NAME_EXISTS" : "AGENT_UPDATE_FAILED", duplicate ? "Another agent already uses this name in the workspace." : "The new agent version could not be saved.", duplicate ? 409 : 503);
  }
}

export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession().catch(() => null);
  if (!session) return fail("UNAUTHENTICATED", "Sign in first.", 401);
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("INVALID_AGENT_ID", "Agent identifier is invalid.", 400);
  try {
    const pool = await getSqlPool();
    const result = await pool.request()
      .input("agentId", sql.UniqueIdentifier, id)
      .input("workspaceId", sql.UniqueIdentifier, session.workspace.workspace_id)
      .query(`UPDATE shap.agents SET status = 'archived', archived_at = SYSUTCDATETIME()
        WHERE agent_id = @agentId AND workspace_id = @workspaceId AND archived_at IS NULL; SELECT @@ROWCOUNT AS affected;`);
    if (!result.recordset[0]?.affected) return fail("AGENT_NOT_FOUND", "Agent was not found in this workspace.", 404);
    return NextResponse.json({ success: true, agent_id: id }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("AGENT_ARCHIVE_FAILED", "Agent could not be archived.", 503);
  }
}
