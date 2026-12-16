-- PostgreSQL equivalents of the ten SQL Server integrity triggers.

CREATE OR REPLACE FUNCTION shap.reject_ledger_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_events_immutable ON shap.audit_events;
CREATE TRIGGER trg_audit_events_immutable BEFORE UPDATE OR DELETE ON shap.audit_events
FOR EACH ROW EXECUTE FUNCTION shap.reject_ledger_mutation();

DROP TRIGGER IF EXISTS trg_run_events_immutable ON shap.run_events;
CREATE TRIGGER trg_run_events_immutable BEFORE UPDATE OR DELETE ON shap.run_events
FOR EACH ROW EXECUTE FUNCTION shap.reject_ledger_mutation();

DROP TRIGGER IF EXISTS trg_approval_decisions_immutable ON shap.approval_decisions;
CREATE TRIGGER trg_approval_decisions_immutable BEFORE UPDATE OR DELETE ON shap.approval_decisions
FOR EACH ROW EXECUTE FUNCTION shap.reject_ledger_mutation();

CREATE OR REPLACE FUNCTION shap.reject_published_policy_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'Published policy_versions are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_policy_versions_immutable ON shap.policy_versions;
CREATE TRIGGER trg_policy_versions_immutable BEFORE UPDATE ON shap.policy_versions
FOR EACH ROW EXECUTE FUNCTION shap.reject_published_policy_mutation();

CREATE OR REPLACE FUNCTION shap.reject_published_agent_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'Published agent_versions are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_agent_versions_immutable ON shap.agent_versions;
CREATE TRIGGER trg_agent_versions_immutable BEFORE UPDATE ON shap.agent_versions
FOR EACH ROW EXECUTE FUNCTION shap.reject_published_agent_mutation();

CREATE OR REPLACE FUNCTION shap.reject_action_payload_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payload IS DISTINCT FROM OLD.payload OR NEW.payload_hash IS DISTINCT FROM OLD.payload_hash THEN
    RAISE EXCEPTION 'action_requests payload is immutable; create a new revision' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_action_payload_immutable ON shap.action_requests;
CREATE TRIGGER trg_action_payload_immutable BEFORE UPDATE ON shap.action_requests
FOR EACH ROW EXECUTE FUNCTION shap.reject_action_payload_mutation();

CREATE OR REPLACE FUNCTION shap.enforce_membership_roles_workspace() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE membership_workspace uuid;
DECLARE role_workspace uuid;
BEGIN
  SELECT workspace_id INTO membership_workspace FROM shap.workspace_memberships WHERE membership_id = NEW.membership_id;
  SELECT workspace_id INTO role_workspace FROM shap.roles WHERE role_id = NEW.role_id;
  IF role_workspace IS NOT NULL AND role_workspace IS DISTINCT FROM membership_workspace THEN
    RAISE EXCEPTION 'Role and membership must belong to the same workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_membership_roles_ws ON shap.membership_roles;
CREATE TRIGGER trg_membership_roles_ws BEFORE INSERT OR UPDATE ON shap.membership_roles
FOR EACH ROW EXECUTE FUNCTION shap.enforce_membership_roles_workspace();

CREATE OR REPLACE FUNCTION shap.enforce_dispatch_gate_valid() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE gate_status varchar(20);
DECLARE gate_expiry timestamptz;
BEGIN
  SELECT status, expires_at INTO gate_status, gate_expiry FROM shap.approval_gates WHERE gate_id = NEW.gate_id;
  IF gate_status IS DISTINCT FROM 'approved' OR gate_expiry IS NULL OR gate_expiry < CURRENT_TIMESTAMP THEN
    RAISE EXCEPTION 'Gate must be approved and unexpired' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_dispatch_gate_valid ON shap.dispatches;
CREATE TRIGGER trg_dispatch_gate_valid BEFORE INSERT ON shap.dispatches
FOR EACH ROW EXECUTE FUNCTION shap.enforce_dispatch_gate_valid();

CREATE OR REPLACE FUNCTION shap.enforce_step_dependencies_same_run() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE source_run uuid;
DECLARE dependency_run uuid;
BEGIN
  SELECT run_id INTO source_run FROM shap.execution_steps WHERE step_id = NEW.step_id;
  SELECT run_id INTO dependency_run FROM shap.execution_steps WHERE step_id = NEW.depends_on_step_id;
  IF source_run IS DISTINCT FROM dependency_run THEN
    RAISE EXCEPTION 'Dependencies must be within the same run' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_step_deps_same_run ON shap.step_dependencies;
CREATE TRIGGER trg_step_deps_same_run BEFORE INSERT OR UPDATE ON shap.step_dependencies
FOR EACH ROW EXECUTE FUNCTION shap.enforce_step_dependencies_same_run();

CREATE OR REPLACE FUNCTION shap.enforce_media_selection_ready() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE variation_status varchar(20);
BEGIN
  SELECT status INTO variation_status FROM shap.media_variations WHERE variation_id = NEW.variation_id;
  IF variation_status IS DISTINCT FROM 'ready' THEN
    RAISE EXCEPTION 'Selected variation must be ready' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_media_selection_ready ON shap.media_selections;
CREATE TRIGGER trg_media_selection_ready BEFORE INSERT OR UPDATE ON shap.media_selections
FOR EACH ROW EXECUTE FUNCTION shap.enforce_media_selection_ready();
