ALTER TABLE shap.agent_run_state
  ADD COLUMN IF NOT EXISTS awaiting_delegations BOOLEAN NOT NULL DEFAULT FALSE;
