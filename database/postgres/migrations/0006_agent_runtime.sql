CREATE TABLE IF NOT EXISTS shap.agent_run_state (
  run_id UUID PRIMARY KEY REFERENCES shap.mission_runs(run_id),
  transcript_json TEXT NOT NULL DEFAULT '[]',
  iteration INT NOT NULL DEFAULT 0,
  lease_token UUID,
  lease_expires_at TIMESTAMPTZ(3),
  completed_at TIMESTAMPTZ(3),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_agent_run_state_transcript CHECK (shap.is_json(transcript_json)),
  CONSTRAINT ck_agent_run_state_iteration CHECK (iteration >= 0),
  CONSTRAINT ck_agent_run_state_lease CHECK ((lease_token IS NULL AND lease_expires_at IS NULL) OR (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS shap.agent_run_delegations (
  delegation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_run_id UUID NOT NULL REFERENCES shap.mission_runs(run_id),
  child_run_id UUID NOT NULL UNIQUE REFERENCES shap.mission_runs(run_id),
  requested_by_user_id UUID NOT NULL REFERENCES shap.users(user_id),
  task TEXT NOT NULL,
  depth INT NOT NULL CHECK (depth BETWEEN 1 AND 3),
  status VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_agent_run_delegations_parent
  ON shap.agent_run_delegations(parent_run_id, created_at DESC);

INSERT INTO shap.tools (code, name, input_schema, is_external, is_write, is_active)
SELECT t.code, t.name, t.input_schema, t.is_external, t.is_write, TRUE
FROM (VALUES
 ('search_workspace_assets', 'Search workspace assets', '{"type":"object","properties":{"query":{"type":"string","maxLength":200},"limit":{"type":"integer","minimum":1,"maximum":20}},"additionalProperties":false}', FALSE, FALSE),
 ('search_workspace_conversations', 'Search workspace conversations', '{"type":"object","properties":{"query":{"type":"string","minLength":2,"maxLength":200},"limit":{"type":"integer","minimum":1,"maximum":20}},"required":["query"],"additionalProperties":false}', FALSE, FALSE),
 ('create_workspace_document', 'Create a workspace document', '{"type":"object","properties":{"title":{"type":"string","minLength":1,"maxLength":180},"content":{"type":"string","minLength":1,"maxLength":80000},"format":{"type":"string","enum":["markdown","text","code"]}},"required":["title","content"],"additionalProperties":false}', FALSE, TRUE),
 ('search_web', 'Search the web using Tavily', '{"type":"object","properties":{"query":{"type":"string","minLength":2,"maxLength":500},"limit":{"type":"integer","minimum":1,"maximum":8}},"required":["query"],"additionalProperties":false}', TRUE, FALSE),
 ('generate_image', 'Generate an image using the configured image API', '{"type":"object","properties":{"prompt":{"type":"string","minLength":1,"maxLength":4000},"size":{"type":"string","enum":["1024x1024","1024x1536","1536x1024"]}},"required":["prompt"],"additionalProperties":false}', TRUE, TRUE),
 ('delegate_agent', 'Delegate a subtask to another workspace agent', '{"type":"object","properties":{"agent_id":{"type":"string","format":"uuid"},"task":{"type":"string","minLength":1,"maxLength":12000}},"required":["agent_id","task"],"additionalProperties":false}', FALSE, TRUE),
 ('get_delegated_results', 'Retrieve results from delegated child agents', '{"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":10}},"additionalProperties":false}', FALSE, FALSE)
) AS t(code, name, input_schema, is_external, is_write)
WHERE NOT EXISTS (SELECT 1 FROM shap.tools existing WHERE existing.code = t.code);
