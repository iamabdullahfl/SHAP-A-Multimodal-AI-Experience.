/* ============================================================
   SHAP – Full SQL Server schema (57 tables, ERD boards B01–B06)
   ============================================================ */
SET NOCOUNT ON;
GO
IF DB_ID('ShapDB') IS NULL CREATE DATABASE ShapDB;
GO
USE ShapDB;
GO
IF SCHEMA_ID('shap') IS NULL EXEC('CREATE SCHEMA shap');
GO

/* ================= B02 CORE: identity ================= */
CREATE TABLE shap.users (
  user_id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_users_id DEFAULT NEWSEQUENTIALID(),
  email           NVARCHAR(320) COLLATE SQL_Latin1_General_CP1_CI_AS NOT NULL,
  display_name    NVARCHAR(200) NOT NULL,
  avatar_asset_id UNIQUEIDENTIFIER NULL,
  status          VARCHAR(20) NOT NULL CONSTRAINT DF_users_status DEFAULT 'active',
  created_at      DATETIME2(3) NOT NULL CONSTRAINT DF_users_created DEFAULT SYSUTCDATETIME(),
  deleted_at      DATETIME2(3) NULL,
  CONSTRAINT PK_users PRIMARY KEY (user_id),
  CONSTRAINT UQ_users_email UNIQUE (email),
  CONSTRAINT CK_users_status CHECK (status IN ('active','suspended','deleted'))
);

CREATE TABLE shap.workspaces (
  workspace_id  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  owner_user_id UNIQUEIDENTIFIER NOT NULL,
  slug          NVARCHAR(100) COLLATE SQL_Latin1_General_CP1_CI_AS NOT NULL,
  name          NVARCHAR(200) NOT NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at    DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  deleted_at    DATETIME2(3) NULL,
  CONSTRAINT PK_workspaces PRIMARY KEY (workspace_id),
  CONSTRAINT UQ_workspaces_slug UNIQUE (slug),
  CONSTRAINT FK_workspaces_owner FOREIGN KEY (owner_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_workspaces_status CHECK (status IN ('active','suspended','deleting','deleted'))
);

/* ================= B05: assets (needed early) ================= */
CREATE TABLE shap.assets (
  asset_id           UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id       UNIQUEIDENTIFIER NOT NULL,
  uploaded_by_user_id UNIQUEIDENTIFIER NULL,
  storage_key        NVARCHAR(1000) NOT NULL,
  mime_type          VARCHAR(255) NOT NULL,
  byte_size          BIGINT NOT NULL,
  sha256             CHAR(64) NOT NULL,
  metadata           NVARCHAR(MAX) NULL,
  status             VARCHAR(20) NOT NULL DEFAULT 'uploading',
  created_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_assets PRIMARY KEY (asset_id),
  CONSTRAINT UQ_assets_ws_asset UNIQUE (workspace_id, asset_id),
  CONSTRAINT FK_assets_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_assets_uploader FOREIGN KEY (uploaded_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_assets_size CHECK (byte_size >= 0),
  CONSTRAINT CK_assets_status CHECK (status IN ('uploading','ready','quarantined','deleted')),
  CONSTRAINT CK_assets_meta CHECK (metadata IS NULL OR ISJSON(metadata)=1)
);
CREATE INDEX IX_assets_ws_sha ON shap.assets(workspace_id, sha256);
CREATE UNIQUE INDEX UQ_assets_storage ON shap.assets(storage_key) WHERE status <> 'deleted';  -- see note
GO
ALTER TABLE shap.users ADD CONSTRAINT FK_users_avatar FOREIGN KEY (avatar_asset_id) REFERENCES shap.assets(asset_id);
GO

/* ================= B02: auth, RBAC, tenant config ================= */
CREATE TABLE shap.auth_identities (
  identity_id      UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  user_id          UNIQUEIDENTIFIER NOT NULL,
  provider         NVARCHAR(100) NOT NULL,
  provider_subject NVARCHAR(400) NOT NULL,
  email_verified   BIT NOT NULL DEFAULT 0,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  last_used_at     DATETIME2(3) NULL,
  CONSTRAINT PK_auth_identities PRIMARY KEY (identity_id),
  CONSTRAINT UQ_auth_provider_subject UNIQUE (provider, provider_subject),
  CONSTRAINT UQ_auth_identity_user UNIQUE (identity_id, user_id),
  CONSTRAINT FK_auth_user FOREIGN KEY (user_id) REFERENCES shap.users(user_id)
);

CREATE TABLE shap.workspace_memberships (
  membership_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id  UNIQUEIDENTIFIER NOT NULL,
  user_id       UNIQUEIDENTIFIER NOT NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'invited',
  joined_at     DATETIME2(3) NULL,
  revoked_at    DATETIME2(3) NULL,
  created_at    DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_memberships PRIMARY KEY (membership_id),
  CONSTRAINT UQ_memberships_ws_user UNIQUE (workspace_id, user_id),
  CONSTRAINT UQ_memberships_ws_id UNIQUE (workspace_id, membership_id),
  CONSTRAINT FK_memberships_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_memberships_user FOREIGN KEY (user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_memberships_status CHECK (status IN ('invited','active','suspended','revoked'))
);

CREATE TABLE shap.sessions (
  session_id          UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  user_id             UNIQUEIDENTIFIER NOT NULL,
  identity_id         UNIQUEIDENTIFIER NOT NULL,
  active_workspace_id UNIQUEIDENTIFIER NULL,
  token_hash          VARCHAR(128) NOT NULL,
  issued_at           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  expires_at          DATETIME2(3) NOT NULL,
  revoked_at          DATETIME2(3) NULL,
  CONSTRAINT PK_sessions PRIMARY KEY (session_id),
  CONSTRAINT UQ_sessions_token UNIQUE (token_hash),
  CONSTRAINT FK_sessions_identity_user FOREIGN KEY (identity_id, user_id) REFERENCES shap.auth_identities(identity_id, user_id),
  CONSTRAINT FK_sessions_ws FOREIGN KEY (active_workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT CK_sessions_exp CHECK (expires_at > issued_at)
);
CREATE INDEX IX_sessions_user ON shap.sessions(user_id) INCLUDE (expires_at, revoked_at);

CREATE TABLE shap.roles (
  role_id      UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id UNIQUEIDENTIFIER NULL,
  name         NVARCHAR(100) NOT NULL,
  description  NVARCHAR(500) NULL,
  is_system    BIT NOT NULL DEFAULT 0,
  created_at   DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_roles PRIMARY KEY (role_id),
  CONSTRAINT UQ_roles_ws_name UNIQUE (workspace_id, name),
  CONSTRAINT UQ_roles_ws_id UNIQUE (workspace_id, role_id),
  CONSTRAINT FK_roles_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id)
);

CREATE TABLE shap.permissions (
  permission_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  code          VARCHAR(100) NOT NULL,
  resource      VARCHAR(100) NOT NULL,
  action        VARCHAR(100) NOT NULL,
  description   NVARCHAR(500) NOT NULL,
  created_at    DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_permissions PRIMARY KEY (permission_id),
  CONSTRAINT UQ_permissions_code UNIQUE (code)
);

CREATE TABLE shap.role_permissions (
  role_id       UNIQUEIDENTIFIER NOT NULL,
  permission_id UNIQUEIDENTIFIER NOT NULL,
  granted_at    DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_role_permissions PRIMARY KEY (role_id, permission_id),
  CONSTRAINT FK_rp_role FOREIGN KEY (role_id) REFERENCES shap.roles(role_id),
  CONSTRAINT FK_rp_perm FOREIGN KEY (permission_id) REFERENCES shap.permissions(permission_id)
);

CREATE TABLE shap.membership_roles (
  membership_id      UNIQUEIDENTIFIER NOT NULL,
  role_id            UNIQUEIDENTIFIER NOT NULL,
  granted_by_user_id UNIQUEIDENTIFIER NOT NULL,
  granted_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  expires_at         DATETIME2(3) NULL,
  CONSTRAINT PK_membership_roles PRIMARY KEY (membership_id, role_id),
  CONSTRAINT FK_mr_membership FOREIGN KEY (membership_id) REFERENCES shap.workspace_memberships(membership_id),
  CONSTRAINT FK_mr_role FOREIGN KEY (role_id) REFERENCES shap.roles(role_id),
  CONSTRAINT FK_mr_grantor FOREIGN KEY (granted_by_user_id) REFERENCES shap.users(user_id)
);
-- same-workspace rule (membership & role) enforced by trigger below

CREATE TABLE shap.workspace_invitations (
  invitation_id          UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id           UNIQUEIDENTIFIER NOT NULL,
  invited_by_user_id     UNIQUEIDENTIFIER NOT NULL,
  accepted_membership_id UNIQUEIDENTIFIER NULL,
  email                  NVARCHAR(320) COLLATE SQL_Latin1_General_CP1_CI_AS NOT NULL,
  token_hash             VARCHAR(128) NOT NULL,
  status                 VARCHAR(20) NOT NULL DEFAULT 'pending',
  expires_at             DATETIME2(3) NOT NULL,
  accepted_at            DATETIME2(3) NULL,
  created_at             DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_invitations PRIMARY KEY (invitation_id),
  CONSTRAINT UQ_invitations_token UNIQUE (token_hash),
  CONSTRAINT FK_inv_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_inv_by FOREIGN KEY (invited_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT FK_inv_membership FOREIGN KEY (workspace_id, accepted_membership_id)
      REFERENCES shap.workspace_memberships(workspace_id, membership_id),
  CONSTRAINT CK_inv_status CHECK (status IN ('pending','accepted','expired','revoked'))
);
CREATE UNIQUE INDEX UQ_inv_pending ON shap.workspace_invitations(workspace_id, email) WHERE status='pending';

CREATE TABLE shap.integration_connections (
  connection_id      UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id       UNIQUEIDENTIFIER NOT NULL,
  created_by_user_id UNIQUEIDENTIFIER NOT NULL,
  provider           NVARCHAR(100) NOT NULL,
  display_name       NVARCHAR(200) NOT NULL,
  secret_ref         NVARCHAR(500) NOT NULL,
  scopes             NVARCHAR(MAX) NOT NULL DEFAULT '[]',   -- JSON array (was text[])
  status             VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  revoked_at         DATETIME2(3) NULL,
  CONSTRAINT PK_connections PRIMARY KEY (connection_id),
  CONSTRAINT UQ_connections_ws_id UNIQUE (workspace_id, connection_id),
  CONSTRAINT FK_conn_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_conn_user FOREIGN KEY (created_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_conn_scopes CHECK (ISJSON(scopes)=1),
  CONSTRAINT CK_conn_status CHECK (status IN ('active','revoked','error'))
);

/* ================= B03: model catalog ================= */
CREATE TABLE shap.model_providers (
  provider_id  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  code         VARCHAR(50) NOT NULL,
  name         NVARCHAR(200) NOT NULL,
  api_base_url NVARCHAR(500) NOT NULL,
  status       VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at   DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_model_providers PRIMARY KEY (provider_id),
  CONSTRAINT UQ_model_providers_code UNIQUE (code),
  CONSTRAINT CK_mp_status CHECK (status IN ('active','disabled'))
);

CREATE TABLE shap.models (
  model_id       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  provider_id    UNIQUEIDENTIFIER NOT NULL,
  model_key      VARCHAR(150) NOT NULL,
  display_name   NVARCHAR(200) NOT NULL,
  modality       VARCHAR(20) NOT NULL,
  context_window INT NULL,
  capabilities   NVARCHAR(MAX) NULL,
  is_active      BIT NOT NULL DEFAULT 1,
  created_at     DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_models PRIMARY KEY (model_id),
  CONSTRAINT UQ_models_provider_key UNIQUE (provider_id, model_key),
  CONSTRAINT FK_models_provider FOREIGN KEY (provider_id) REFERENCES shap.model_providers(provider_id),
  CONSTRAINT CK_models_modality CHECK (modality IN ('text','image','video','3d','audio','embedding')),
  CONSTRAINT CK_models_ctx CHECK (context_window IS NULL OR context_window > 0),
  CONSTRAINT CK_models_caps CHECK (capabilities IS NULL OR ISJSON(capabilities)=1)
);

CREATE TABLE shap.workspace_settings (
  workspace_id       UNIQUEIDENTIFIER NOT NULL,
  default_model_id   UNIQUEIDENTIFIER NULL,
  retention_days     INT NOT NULL DEFAULT 365,
  require_approval   BIT NOT NULL DEFAULT 1,
  monthly_budget_usd DECIMAL(18,4) NULL,
  updated_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_workspace_settings PRIMARY KEY (workspace_id),
  CONSTRAINT FK_ws_settings_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_ws_settings_model FOREIGN KEY (default_model_id) REFERENCES shap.models(model_id),
  CONSTRAINT CK_ws_settings_ret CHECK (retention_days > 0),
  CONSTRAINT CK_ws_settings_budget CHECK (monthly_budget_usd IS NULL OR monthly_budget_usd >= 0)
);

/* ================= B03: conversations ================= */
CREATE TABLE shap.conversations (
  conversation_id        UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id           UNIQUEIDENTIFIER NOT NULL,
  created_by_user_id     UNIQUEIDENTIFIER NOT NULL,
  default_model_id       UNIQUEIDENTIFIER NULL,
  forked_from_message_id UNIQUEIDENTIFIER NULL,
  title                  NVARCHAR(500) NOT NULL DEFAULT N'New conversation',
  visibility             VARCHAR(20) NOT NULL DEFAULT 'private',
  created_at             DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  archived_at            DATETIME2(3) NULL,
  CONSTRAINT PK_conversations PRIMARY KEY (conversation_id),
  CONSTRAINT UQ_conv_ws_id UNIQUE (workspace_id, conversation_id),
  CONSTRAINT FK_conv_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_conv_user FOREIGN KEY (created_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT FK_conv_model FOREIGN KEY (default_model_id) REFERENCES shap.models(model_id),
  CONSTRAINT CK_conv_vis CHECK (visibility IN ('private','workspace'))
);
CREATE INDEX IX_conv_ws_created ON shap.conversations(workspace_id, created_at DESC) WHERE archived_at IS NULL;

CREATE TABLE shap.messages (
  message_id        UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  conversation_id   UNIQUEIDENTIFIER NOT NULL,
  author_user_id    UNIQUEIDENTIFIER NULL,
  parent_message_id UNIQUEIDENTIFIER NULL,
  sequence_no       BIGINT NOT NULL,
  role              VARCHAR(20) NOT NULL,
  content           NVARCHAR(MAX) NOT NULL,
  status            VARCHAR(20) NOT NULL DEFAULT 'complete',
  created_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_messages PRIMARY KEY (message_id),
  CONSTRAINT UQ_messages_conv_seq UNIQUE (conversation_id, sequence_no),
  CONSTRAINT UQ_messages_conv_id UNIQUE (conversation_id, message_id),
  CONSTRAINT FK_msg_conv FOREIGN KEY (conversation_id) REFERENCES shap.conversations(conversation_id),
  CONSTRAINT FK_msg_author FOREIGN KEY (author_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT FK_msg_parent FOREIGN KEY (conversation_id, parent_message_id) REFERENCES shap.messages(conversation_id, message_id),
  CONSTRAINT CK_msg_role CHECK (role IN ('user','assistant','system','tool')),
  CONSTRAINT CK_msg_status CHECK (status IN ('draft','streaming','complete','failed')),
  CONSTRAINT CK_msg_user_author CHECK (role <> 'user' OR author_user_id IS NOT NULL),
  CONSTRAINT CK_msg_content CHECK (ISJSON(content)=1 OR role IS NOT NULL),
  CONSTRAINT CK_msg_noself CHECK (parent_message_id IS NULL OR parent_message_id <> message_id)
);
GO
ALTER TABLE shap.conversations ADD CONSTRAINT FK_conv_fork FOREIGN KEY (forked_from_message_id) REFERENCES shap.messages(message_id);
GO

CREATE TABLE shap.conversation_participants (
  conversation_id      UNIQUEIDENTIFIER NOT NULL,
  membership_id        UNIQUEIDENTIFIER NOT NULL,
  access_level         VARCHAR(20) NOT NULL DEFAULT 'member',
  joined_at            DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  last_read_message_id UNIQUEIDENTIFIER NULL,
  CONSTRAINT PK_conv_participants PRIMARY KEY (conversation_id, membership_id),
  CONSTRAINT FK_cp_conv FOREIGN KEY (conversation_id) REFERENCES shap.conversations(conversation_id),
  CONSTRAINT FK_cp_membership FOREIGN KEY (membership_id) REFERENCES shap.workspace_memberships(membership_id),
  CONSTRAINT FK_cp_lastread FOREIGN KEY (conversation_id, last_read_message_id) REFERENCES shap.messages(conversation_id, message_id),
  CONSTRAINT CK_cp_access CHECK (access_level IN ('owner','editor','member','viewer'))
);

CREATE TABLE shap.message_attachments (
  message_id     UNIQUEIDENTIFIER NOT NULL,
  asset_id       UNIQUEIDENTIFIER NOT NULL,
  ordinal        INT NOT NULL,
  context_mode   VARCHAR(20) NOT NULL DEFAULT 'include',
  extracted_text NVARCHAR(MAX) NULL,
  attached_at    DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_msg_attachments PRIMARY KEY (message_id, asset_id),
  CONSTRAINT UQ_msg_attach_ord UNIQUE (message_id, ordinal),
  CONSTRAINT FK_ma_msg FOREIGN KEY (message_id) REFERENCES shap.messages(message_id),
  CONSTRAINT FK_ma_asset FOREIGN KEY (asset_id) REFERENCES shap.assets(asset_id),
  CONSTRAINT CK_ma_mode CHECK (context_mode IN ('include','reference'))
);

CREATE TABLE shap.message_citations (
  citation_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  message_id  UNIQUEIDENTIFIER NOT NULL,
  asset_id    UNIQUEIDENTIFIER NULL,
  source_url  NVARCHAR(2000) NULL,
  title       NVARCHAR(500) NOT NULL,
  locator     NVARCHAR(MAX) NULL,
  ordinal     INT NOT NULL,
  created_at  DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_msg_citations PRIMARY KEY (citation_id),
  CONSTRAINT UQ_msg_cit_ord UNIQUE (message_id, ordinal),
  CONSTRAINT FK_mc_msg FOREIGN KEY (message_id) REFERENCES shap.messages(message_id),
  CONSTRAINT FK_mc_asset FOREIGN KEY (asset_id) REFERENCES shap.assets(asset_id),
  CONSTRAINT CK_mc_xor CHECK ((asset_id IS NOT NULL AND source_url IS NULL) OR (asset_id IS NULL AND source_url IS NOT NULL)),
  CONSTRAINT CK_mc_locator CHECK (locator IS NULL OR ISJSON(locator)=1)
);

CREATE TABLE shap.message_feedback (
  message_id UNIQUEIDENTIFIER NOT NULL,
  user_id    UNIQUEIDENTIFIER NOT NULL,
  rating     VARCHAR(20) NOT NULL,
  reason     NVARCHAR(1000) NULL,
  created_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  updated_at DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_msg_feedback PRIMARY KEY (message_id, user_id),
  CONSTRAINT FK_mf_msg FOREIGN KEY (message_id) REFERENCES shap.messages(message_id),
  CONSTRAINT FK_mf_user FOREIGN KEY (user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_mf_rating CHECK (rating IN ('helpful','needs_fix'))
);

/* ================= B04: agents, missions, execution ================= */
CREATE TABLE shap.agents (
  agent_id           UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id       UNIQUEIDENTIFIER NOT NULL,
  created_by_user_id UNIQUEIDENTIFIER NOT NULL,
  name               NVARCHAR(200) NOT NULL,
  description        NVARCHAR(2000) NULL,
  status             VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  archived_at        DATETIME2(3) NULL,
  CONSTRAINT PK_agents PRIMARY KEY (agent_id),
  CONSTRAINT UQ_agents_ws_name UNIQUE (workspace_id, name),
  CONSTRAINT UQ_agents_ws_id UNIQUE (workspace_id, agent_id),
  CONSTRAINT FK_agents_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_agents_user FOREIGN KEY (created_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_agents_status CHECK (status IN ('draft','active','archived'))
);

CREATE TABLE shap.agent_versions (
  agent_version_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  agent_id         UNIQUEIDENTIFIER NOT NULL,
  model_id         UNIQUEIDENTIFIER NOT NULL,
  version_no       INT NOT NULL,
  system_prompt    NVARCHAR(MAX) NOT NULL,
  configuration    NVARCHAR(MAX) NOT NULL DEFAULT '{}',
  published_at     DATETIME2(3) NULL,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_agent_versions PRIMARY KEY (agent_version_id),
  CONSTRAINT UQ_agent_versions_no UNIQUE (agent_id, version_no),
  CONSTRAINT FK_av_agent FOREIGN KEY (agent_id) REFERENCES shap.agents(agent_id),
  CONSTRAINT FK_av_model FOREIGN KEY (model_id) REFERENCES shap.models(model_id),
  CONSTRAINT CK_av_no CHECK (version_no > 0),
  CONSTRAINT CK_av_cfg CHECK (ISJSON(configuration)=1)
);

CREATE TABLE shap.tools (
  tool_id       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  code          VARCHAR(100) NOT NULL,
  name          NVARCHAR(200) NOT NULL,
  input_schema  NVARCHAR(MAX) NOT NULL,
  output_schema NVARCHAR(MAX) NULL,
  is_external   BIT NOT NULL DEFAULT 0,
  is_write      BIT NOT NULL DEFAULT 0,
  is_active     BIT NOT NULL DEFAULT 1,
  CONSTRAINT PK_tools PRIMARY KEY (tool_id),
  CONSTRAINT UQ_tools_code UNIQUE (code),
  CONSTRAINT CK_tools_in CHECK (ISJSON(input_schema)=1),
  CONSTRAINT CK_tools_out CHECK (output_schema IS NULL OR ISJSON(output_schema)=1)
);

CREATE TABLE shap.agent_tools (
  agent_version_id UNIQUEIDENTIFIER NOT NULL,
  tool_id          UNIQUEIDENTIFIER NOT NULL,
  allow_write      BIT NOT NULL DEFAULT 0,
  limits           NVARCHAR(MAX) NULL,
  granted_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_agent_tools PRIMARY KEY (agent_version_id, tool_id),
  CONSTRAINT FK_at_ver FOREIGN KEY (agent_version_id) REFERENCES shap.agent_versions(agent_version_id),
  CONSTRAINT FK_at_tool FOREIGN KEY (tool_id) REFERENCES shap.tools(tool_id),
  CONSTRAINT CK_at_limits CHECK (limits IS NULL OR ISJSON(limits)=1)
);

CREATE TABLE shap.missions (
  mission_id         UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id       UNIQUEIDENTIFIER NOT NULL,
  agent_version_id   UNIQUEIDENTIFIER NOT NULL,
  created_by_user_id UNIQUEIDENTIFIER NOT NULL,
  conversation_id    UNIQUEIDENTIFIER NULL,
  goal               NVARCHAR(MAX) NOT NULL,
  status             VARCHAR(20) NOT NULL DEFAULT 'draft',
  created_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  cancelled_at       DATETIME2(3) NULL,
  CONSTRAINT PK_missions PRIMARY KEY (mission_id),
  CONSTRAINT UQ_missions_ws_id UNIQUE (workspace_id, mission_id),
  CONSTRAINT FK_mis_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_mis_ver FOREIGN KEY (agent_version_id) REFERENCES shap.agent_versions(agent_version_id),
  CONSTRAINT FK_mis_user FOREIGN KEY (created_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT FK_mis_conv FOREIGN KEY (workspace_id, conversation_id) REFERENCES shap.conversations(workspace_id, conversation_id),
  CONSTRAINT CK_mis_status CHECK (status IN ('draft','active','completed','cancelled'))
);
CREATE INDEX IX_missions_ws_status ON shap.missions(workspace_id, status);

CREATE TABLE shap.mission_runs (
  run_id       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  mission_id   UNIQUEIDENTIFIER NOT NULL,
  attempt_no   INT NOT NULL,
  status       VARCHAR(20) NOT NULL DEFAULT 'queued',
  control_mode VARCHAR(20) NOT NULL DEFAULT 'autonomous',
  started_at   DATETIME2(3) NULL,
  ended_at     DATETIME2(3) NULL,
  error        NVARCHAR(MAX) NULL,
  trace_id     VARCHAR(64) NOT NULL,
  CONSTRAINT PK_mission_runs PRIMARY KEY (run_id),
  CONSTRAINT UQ_runs_attempt UNIQUE (mission_id, attempt_no),
  CONSTRAINT FK_runs_mission FOREIGN KEY (mission_id) REFERENCES shap.missions(mission_id),
  CONSTRAINT CK_runs_attempt CHECK (attempt_no > 0),
  CONSTRAINT CK_runs_status CHECK (status IN ('queued','running','paused','succeeded','failed','aborted')),
  CONSTRAINT CK_runs_mode CHECK (control_mode IN ('autonomous','human')),
  CONSTRAINT CK_runs_time CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at),
  CONSTRAINT CK_runs_err CHECK (error IS NULL OR ISJSON(error)=1)
);
CREATE INDEX IX_runs_trace ON shap.mission_runs(trace_id);

CREATE TABLE shap.execution_steps (
  step_id     UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  run_id      UNIQUEIDENTIFIER NOT NULL,
  sequence_no INT NOT NULL,
  kind        VARCHAR(20) NOT NULL,
  label       NVARCHAR(500) NOT NULL,
  status      VARCHAR(20) NOT NULL DEFAULT 'queued',
  input       NVARCHAR(MAX) NULL,
  started_at  DATETIME2(3) NULL,
  ended_at    DATETIME2(3) NULL,
  error       NVARCHAR(MAX) NULL,
  CONSTRAINT PK_exec_steps PRIMARY KEY (step_id),
  CONSTRAINT UQ_steps_run_seq UNIQUE (run_id, sequence_no),
  CONSTRAINT UQ_steps_run_id UNIQUE (run_id, step_id),
  CONSTRAINT FK_steps_run FOREIGN KEY (run_id) REFERENCES shap.mission_runs(run_id),
  CONSTRAINT CK_steps_kind CHECK (kind IN ('model','tool','action')),
  CONSTRAINT CK_steps_status CHECK (status IN ('queued','running','succeeded','failed','aborted')),
  CONSTRAINT CK_steps_input CHECK (input IS NULL OR ISJSON(input)=1),
  CONSTRAINT CK_steps_err CHECK (error IS NULL OR ISJSON(error)=1)
);

CREATE TABLE shap.step_dependencies (
  step_id            UNIQUEIDENTIFIER NOT NULL,
  depends_on_step_id UNIQUEIDENTIFIER NOT NULL,
  condition          VARCHAR(20) NOT NULL DEFAULT 'success',
  created_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_step_deps PRIMARY KEY (step_id, depends_on_step_id),
  CONSTRAINT FK_sd_step FOREIGN KEY (step_id) REFERENCES shap.execution_steps(step_id),
  CONSTRAINT FK_sd_dep FOREIGN KEY (depends_on_step_id) REFERENCES shap.execution_steps(step_id),
  CONSTRAINT CK_sd_self CHECK (step_id <> depends_on_step_id),
  CONSTRAINT CK_sd_cond CHECK (condition IN ('success','completion','failure'))
);

CREATE TABLE shap.run_events (
  run_event_id  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  run_id        UNIQUEIDENTIFIER NOT NULL,
  step_id       UNIQUEIDENTIFIER NULL,
  actor_user_id UNIQUEIDENTIFIER NULL,
  event_type    VARCHAR(50) NOT NULL,
  sequence_no   BIGINT NOT NULL,
  metrics       NVARCHAR(MAX) NOT NULL DEFAULT '{}',
  occurred_at   DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_run_events PRIMARY KEY (run_event_id),
  CONSTRAINT UQ_run_events_seq UNIQUE (run_id, sequence_no),
  CONSTRAINT FK_re_run_step FOREIGN KEY (run_id, step_id) REFERENCES shap.execution_steps(run_id, step_id),
  CONSTRAINT FK_re_run FOREIGN KEY (run_id) REFERENCES shap.mission_runs(run_id),
  CONSTRAINT FK_re_actor FOREIGN KEY (actor_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_re_metrics CHECK (ISJSON(metrics)=1)
);

CREATE TABLE shap.tool_calls (
  tool_call_id  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  step_id       UNIQUEIDENTIFIER NOT NULL,
  tool_id       UNIQUEIDENTIFIER NOT NULL,
  connection_id UNIQUEIDENTIFIER NULL,
  call_no       INT NOT NULL,
  arguments     NVARCHAR(MAX) NOT NULL DEFAULT '{}',
  result        NVARCHAR(MAX) NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'pending',
  started_at    DATETIME2(3) NULL,
  ended_at      DATETIME2(3) NULL,
  CONSTRAINT PK_tool_calls PRIMARY KEY (tool_call_id),
  CONSTRAINT UQ_tool_calls_no UNIQUE (step_id, call_no),
  CONSTRAINT FK_tc_step FOREIGN KEY (step_id) REFERENCES shap.execution_steps(step_id),
  CONSTRAINT FK_tc_tool FOREIGN KEY (tool_id) REFERENCES shap.tools(tool_id),
  CONSTRAINT FK_tc_conn FOREIGN KEY (connection_id) REFERENCES shap.integration_connections(connection_id),
  CONSTRAINT CK_tc_status CHECK (status IN ('pending','running','succeeded','failed','blocked')),
  CONSTRAINT CK_tc_args CHECK (ISJSON(arguments)=1),
  CONSTRAINT CK_tc_res CHECK (result IS NULL OR ISJSON(result)=1)
);

CREATE TABLE shap.artifacts (
  artifact_id  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id UNIQUEIDENTIFIER NOT NULL,
  step_id      UNIQUEIDENTIFIER NOT NULL,
  tool_call_id UNIQUEIDENTIFIER NULL,
  asset_id     UNIQUEIDENTIFIER NOT NULL,
  kind         VARCHAR(30) NOT NULL,
  title        NVARCHAR(500) NOT NULL,
  created_at   DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_artifacts PRIMARY KEY (artifact_id),
  CONSTRAINT UQ_artifacts_ws_id UNIQUE (workspace_id, artifact_id),
  CONSTRAINT FK_art_ws_asset FOREIGN KEY (workspace_id, asset_id) REFERENCES shap.assets(workspace_id, asset_id),
  CONSTRAINT FK_art_step FOREIGN KEY (step_id) REFERENCES shap.execution_steps(step_id),
  CONSTRAINT FK_art_call FOREIGN KEY (tool_call_id) REFERENCES shap.tool_calls(tool_call_id),
  CONSTRAINT CK_art_kind CHECK (kind IN ('code','report','dataset','sandbox_result'))
);

CREATE TABLE shap.artifact_links (
  artifact_link_id   UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  artifact_id        UNIQUEIDENTIFIER NOT NULL,
  message_id         UNIQUEIDENTIFIER NULL,
  mission_id         UNIQUEIDENTIFIER NULL,
  created_by_user_id UNIQUEIDENTIFIER NOT NULL,
  linked_at          DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_artifact_links PRIMARY KEY (artifact_link_id),
  CONSTRAINT FK_al_art FOREIGN KEY (artifact_id) REFERENCES shap.artifacts(artifact_id),
  CONSTRAINT FK_al_msg FOREIGN KEY (message_id) REFERENCES shap.messages(message_id),
  CONSTRAINT FK_al_mis FOREIGN KEY (mission_id) REFERENCES shap.missions(mission_id),
  CONSTRAINT FK_al_user FOREIGN KEY (created_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_al_xor CHECK ((message_id IS NOT NULL AND mission_id IS NULL) OR (message_id IS NULL AND mission_id IS NOT NULL))
);
CREATE UNIQUE INDEX UQ_al_msg ON shap.artifact_links(artifact_id, message_id) WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX UQ_al_mis ON shap.artifact_links(artifact_id, mission_id) WHERE mission_id IS NOT NULL;

/* ================= B05: media ================= */
CREATE TABLE shap.media_jobs (
  job_id              UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id        UNIQUEIDENTIFIER NOT NULL,
  model_id            UNIQUEIDENTIFIER NOT NULL,
  requested_by_user_id UNIQUEIDENTIFIER NOT NULL,
  parent_variation_id UNIQUEIDENTIFIER NULL,
  operation           VARCHAR(20) NOT NULL,
  prompt              NVARCHAR(MAX) NOT NULL,
  parameters          NVARCHAR(MAX) NOT NULL DEFAULT '{}',
  status              VARCHAR(20) NOT NULL DEFAULT 'queued',
  requested_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_media_jobs PRIMARY KEY (job_id),
  CONSTRAINT UQ_media_jobs_ws_id UNIQUE (workspace_id, job_id),
  CONSTRAINT FK_mj_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_mj_model FOREIGN KEY (model_id) REFERENCES shap.models(model_id),
  CONSTRAINT FK_mj_user FOREIGN KEY (requested_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_mj_op CHECK (operation IN ('generate','branch','upscale','inpaint')),
  CONSTRAINT CK_mj_status CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  CONSTRAINT CK_mj_params CHECK (ISJSON(parameters)=1)
);

CREATE TABLE shap.media_job_attempts (
  media_attempt_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  job_id           UNIQUEIDENTIFIER NOT NULL,
  attempt_no       INT NOT NULL,
  status           VARCHAR(20) NOT NULL DEFAULT 'queued',
  started_at       DATETIME2(3) NULL,
  finished_at      DATETIME2(3) NULL,
  error            NVARCHAR(MAX) NULL,
  provider_job_id  NVARCHAR(200) NULL,
  CONSTRAINT PK_media_attempts PRIMARY KEY (media_attempt_id),
  CONSTRAINT UQ_media_attempts_no UNIQUE (job_id, attempt_no),
  CONSTRAINT UQ_media_attempts_job_id UNIQUE (job_id, media_attempt_id),
  CONSTRAINT FK_ma_job FOREIGN KEY (job_id) REFERENCES shap.media_jobs(job_id),
  CONSTRAINT CK_ma_status CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  CONSTRAINT CK_ma_err CHECK (error IS NULL OR ISJSON(error)=1)
);

CREATE TABLE shap.media_variations (
  variation_id     UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  job_id           UNIQUEIDENTIFIER NOT NULL,
  media_attempt_id UNIQUEIDENTIFIER NOT NULL,
  asset_id         UNIQUEIDENTIFIER NULL,
  ordinal          INT NOT NULL,
  seed             BIGINT NULL,
  status           VARCHAR(20) NOT NULL DEFAULT 'pending',
  quality_metrics  NVARCHAR(MAX) NULL,
  created_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_media_variations PRIMARY KEY (variation_id),
  CONSTRAINT UQ_variations_ord UNIQUE (job_id, ordinal),
  CONSTRAINT UQ_variations_job_id UNIQUE (job_id, variation_id),
  CONSTRAINT FK_mv_attempt FOREIGN KEY (job_id, media_attempt_id) REFERENCES shap.media_job_attempts(job_id, media_attempt_id),
  CONSTRAINT FK_mv_asset FOREIGN KEY (asset_id) REFERENCES shap.assets(asset_id),
  CONSTRAINT CK_mv_status CHECK (status IN ('pending','ready','failed')),
  CONSTRAINT CK_mv_ready CHECK (status <> 'ready' OR asset_id IS NOT NULL),
  CONSTRAINT CK_mv_q CHECK (quality_metrics IS NULL OR ISJSON(quality_metrics)=1)
);
GO
ALTER TABLE shap.media_jobs ADD CONSTRAINT FK_mj_parent_var FOREIGN KEY (parent_variation_id) REFERENCES shap.media_variations(variation_id);
GO

CREATE TABLE shap.media_job_inputs (
  job_id    UNIQUEIDENTIFIER NOT NULL,
  asset_id  UNIQUEIDENTIFIER NOT NULL,
  purpose   VARCHAR(20) NOT NULL,
  ordinal   INT NOT NULL,
  transform NVARCHAR(MAX) NULL,
  added_at  DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_media_job_inputs PRIMARY KEY (job_id, asset_id),
  CONSTRAINT UQ_mji_ord UNIQUE (job_id, ordinal),
  CONSTRAINT FK_mji_job FOREIGN KEY (job_id) REFERENCES shap.media_jobs(job_id),
  CONSTRAINT FK_mji_asset FOREIGN KEY (asset_id) REFERENCES shap.assets(asset_id),
  CONSTRAINT CK_mji_purpose CHECK (purpose IN ('reference','source','mask')),
  CONSTRAINT CK_mji_tr CHECK (transform IS NULL OR ISJSON(transform)=1)
);

CREATE TABLE shap.asset_derivations (
  child_asset_id  UNIQUEIDENTIFIER NOT NULL,
  parent_asset_id UNIQUEIDENTIFIER NOT NULL,
  job_id          UNIQUEIDENTIFIER NULL,
  operation       VARCHAR(30) NOT NULL,
  transform       NVARCHAR(MAX) NULL,
  created_at      DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_asset_derivations PRIMARY KEY (child_asset_id),
  CONSTRAINT FK_ad_child FOREIGN KEY (child_asset_id) REFERENCES shap.assets(asset_id),
  CONSTRAINT FK_ad_parent FOREIGN KEY (parent_asset_id) REFERENCES shap.assets(asset_id),
  CONSTRAINT FK_ad_job FOREIGN KEY (job_id) REFERENCES shap.media_jobs(job_id),
  CONSTRAINT CK_ad_self CHECK (child_asset_id <> parent_asset_id),
  CONSTRAINT CK_ad_tr CHECK (transform IS NULL OR ISJSON(transform)=1)
);

CREATE TABLE shap.media_selections (
  job_id       UNIQUEIDENTIFIER NOT NULL,
  user_id      UNIQUEIDENTIFIER NOT NULL,
  variation_id UNIQUEIDENTIFIER NOT NULL,
  selected_at  DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_media_selections PRIMARY KEY (job_id, user_id),
  CONSTRAINT FK_ms_user FOREIGN KEY (user_id) REFERENCES shap.users(user_id),
  CONSTRAINT FK_ms_var_job FOREIGN KEY (job_id, variation_id) REFERENCES shap.media_variations(job_id, variation_id)
);

CREATE TABLE shap.asset_collections (
  collection_id      UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id       UNIQUEIDENTIFIER NOT NULL,
  created_by_user_id UNIQUEIDENTIFIER NOT NULL,
  name               NVARCHAR(200) NOT NULL,
  description        NVARCHAR(2000) NULL,
  visibility         VARCHAR(20) NOT NULL DEFAULT 'private',
  created_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  archived_at        DATETIME2(3) NULL,
  CONSTRAINT PK_asset_collections PRIMARY KEY (collection_id),
  CONSTRAINT UQ_collections_ws_id UNIQUE (workspace_id, collection_id),
  CONSTRAINT FK_ac_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_ac_user FOREIGN KEY (created_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_ac_vis CHECK (visibility IN ('private','workspace'))
);

CREATE TABLE shap.collection_assets (
  collection_id    UNIQUEIDENTIFIER NOT NULL,
  asset_id         UNIQUEIDENTIFIER NOT NULL,
  added_by_user_id UNIQUEIDENTIFIER NOT NULL,
  ordinal          INT NOT NULL DEFAULT 0,
  added_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_collection_assets PRIMARY KEY (collection_id, asset_id),
  CONSTRAINT FK_ca_col FOREIGN KEY (collection_id) REFERENCES shap.asset_collections(collection_id),
  CONSTRAINT FK_ca_asset FOREIGN KEY (asset_id) REFERENCES shap.assets(asset_id),
  CONSTRAINT FK_ca_user FOREIGN KEY (added_by_user_id) REFERENCES shap.users(user_id)
);

CREATE TABLE shap.tags (
  tag_id       UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id UNIQUEIDENTIFIER NOT NULL,
  name         NVARCHAR(100) COLLATE SQL_Latin1_General_CP1_CI_AS NOT NULL,
  created_at   DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_tags PRIMARY KEY (tag_id),
  CONSTRAINT UQ_tags_ws_name UNIQUE (workspace_id, name),
  CONSTRAINT FK_tags_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id)
);

CREATE TABLE shap.asset_tags (
  asset_id         UNIQUEIDENTIFIER NOT NULL,
  tag_id           UNIQUEIDENTIFIER NOT NULL,
  tagged_by_user_id UNIQUEIDENTIFIER NOT NULL,
  tagged_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_asset_tags PRIMARY KEY (asset_id, tag_id),
  CONSTRAINT FK_at2_asset FOREIGN KEY (asset_id) REFERENCES shap.assets(asset_id),
  CONSTRAINT FK_at2_tag FOREIGN KEY (tag_id) REFERENCES shap.tags(tag_id),
  CONSTRAINT FK_at2_user FOREIGN KEY (tagged_by_user_id) REFERENCES shap.users(user_id)
);

CREATE TABLE shap.asset_exports (
  export_id            UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id         UNIQUEIDENTIFIER NOT NULL,
  asset_id             UNIQUEIDENTIFIER NOT NULL,
  requested_by_user_id UNIQUEIDENTIFIER NOT NULL,
  format               VARCHAR(30) NOT NULL,
  status               VARCHAR(20) NOT NULL DEFAULT 'pending',
  download_ref         NVARCHAR(1000) NULL,
  created_at           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  expires_at           DATETIME2(3) NOT NULL,
  CONSTRAINT PK_asset_exports PRIMARY KEY (export_id),
  CONSTRAINT FK_ae_ws_asset FOREIGN KEY (workspace_id, asset_id) REFERENCES shap.assets(workspace_id, asset_id),
  CONSTRAINT FK_ae_user FOREIGN KEY (requested_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_ae_status CHECK (status IN ('pending','ready','failed','expired'))
);

/* ================= B03: metering ================= */
CREATE TABLE shap.model_requests (
  request_id          UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id        UNIQUEIDENTIFIER NOT NULL,
  model_id            UNIQUEIDENTIFIER NOT NULL,
  message_id          UNIQUEIDENTIFIER NULL,
  step_id             UNIQUEIDENTIFIER NULL,
  media_attempt_id    UNIQUEIDENTIFIER NULL,
  provider_request_id NVARCHAR(200) NULL,
  parameters          NVARCHAR(MAX) NOT NULL DEFAULT '{}',
  status              VARCHAR(20) NOT NULL DEFAULT 'pending',
  requested_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_model_requests PRIMARY KEY (request_id),
  CONSTRAINT FK_mr2_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_mr2_model FOREIGN KEY (model_id) REFERENCES shap.models(model_id),
  CONSTRAINT FK_mr2_msg FOREIGN KEY (message_id) REFERENCES shap.messages(message_id),
  CONSTRAINT FK_mr2_step FOREIGN KEY (step_id) REFERENCES shap.execution_steps(step_id),
  CONSTRAINT FK_mr2_attempt FOREIGN KEY (media_attempt_id) REFERENCES shap.media_job_attempts(media_attempt_id),
  CONSTRAINT CK_mr2_xor CHECK (
    (CASE WHEN message_id IS NULL THEN 0 ELSE 1 END
   + CASE WHEN step_id IS NULL THEN 0 ELSE 1 END
   + CASE WHEN media_attempt_id IS NULL THEN 0 ELSE 1 END) = 1),
  CONSTRAINT CK_mr2_status CHECK (status IN ('pending','streaming','succeeded','failed','cancelled')),
  CONSTRAINT CK_mr2_params CHECK (ISJSON(parameters)=1)
);
CREATE INDEX IX_mr2_ws_time ON shap.model_requests(workspace_id, requested_at DESC);

CREATE TABLE shap.model_usage (
  request_id    UNIQUEIDENTIFIER NOT NULL,
  input_tokens  BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  cached_tokens BIGINT NOT NULL DEFAULT 0,
  cost_usd      DECIMAL(18,6) NOT NULL DEFAULT 0,
  latency_ms    INT NOT NULL DEFAULT 0,
  duration_ms   INT NOT NULL DEFAULT 0,
  recorded_at   DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_model_usage PRIMARY KEY (request_id),
  CONSTRAINT FK_mu_req FOREIGN KEY (request_id) REFERENCES shap.model_requests(request_id),
  CONSTRAINT CK_mu_nonneg CHECK (input_tokens>=0 AND output_tokens>=0 AND cached_tokens>=0
                                 AND cost_usd>=0 AND latency_ms>=0 AND duration_ms>=0)
);

/* ================= B06: safety, approval, dispatch, audit ================= */
CREATE TABLE shap.safety_policies (
  policy_id          UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id       UNIQUEIDENTIFIER NOT NULL,
  created_by_user_id UNIQUEIDENTIFIER NOT NULL,
  name               NVARCHAR(200) NOT NULL,
  description        NVARCHAR(2000) NULL,
  status             VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at         DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_safety_policies PRIMARY KEY (policy_id),
  CONSTRAINT UQ_policies_ws_name UNIQUE (workspace_id, name),
  CONSTRAINT FK_sp_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_sp_user FOREIGN KEY (created_by_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_sp_status CHECK (status IN ('draft','active','retired'))
);

CREATE TABLE shap.policy_versions (
  policy_version_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  policy_id         UNIQUEIDENTIFIER NOT NULL,
  version_no        INT NOT NULL,
  rule_definition   NVARCHAR(MAX) NOT NULL,
  effect            VARCHAR(20) NOT NULL,
  severity          VARCHAR(20) NOT NULL,
  published_at      DATETIME2(3) NULL,
  created_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_policy_versions PRIMARY KEY (policy_version_id),
  CONSTRAINT UQ_pv_no UNIQUE (policy_id, version_no),
  CONSTRAINT FK_pv_policy FOREIGN KEY (policy_id) REFERENCES shap.safety_policies(policy_id),
  CONSTRAINT CK_pv_rule CHECK (ISJSON(rule_definition)=1),
  CONSTRAINT CK_pv_effect CHECK (effect IN ('allow','block','require_approval')),
  CONSTRAINT CK_pv_sev CHECK (severity IN ('low','medium','high','critical'))
);

CREATE TABLE shap.action_requests (
  action_id            UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id         UNIQUEIDENTIFIER NOT NULL,
  tool_call_id         UNIQUEIDENTIFIER NOT NULL,
  connection_id        UNIQUEIDENTIFIER NOT NULL,
  supersedes_action_id UNIQUEIDENTIFIER NULL,
  payload              NVARCHAR(MAX) NOT NULL,
  payload_hash         CHAR(64) NOT NULL,
  risk_level           VARCHAR(20) NOT NULL,
  status               VARCHAR(20) NOT NULL DEFAULT 'pending_checks',
  created_at           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_action_requests PRIMARY KEY (action_id),
  CONSTRAINT UQ_actions_id_hash UNIQUE (action_id, payload_hash),
  CONSTRAINT UQ_actions_ws_id UNIQUE (workspace_id, action_id),
  CONSTRAINT FK_ar_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_ar_call FOREIGN KEY (tool_call_id) REFERENCES shap.tool_calls(tool_call_id),
  CONSTRAINT FK_ar_conn FOREIGN KEY (workspace_id, connection_id) REFERENCES shap.integration_connections(workspace_id, connection_id),
  CONSTRAINT FK_ar_super FOREIGN KEY (supersedes_action_id) REFERENCES shap.action_requests(action_id),
  CONSTRAINT CK_ar_payload CHECK (ISJSON(payload)=1),
  CONSTRAINT CK_ar_risk CHECK (risk_level IN ('low','medium','high','critical')),
  CONSTRAINT CK_ar_status CHECK (status IN ('pending_checks','awaiting_approval','approved','denied','expired','superseded','dispatched','failed')),
  CONSTRAINT CK_ar_super_self CHECK (supersedes_action_id IS NULL OR supersedes_action_id <> action_id)
);

CREATE TABLE shap.policy_checks (
  check_id          UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  action_id         UNIQUEIDENTIFIER NOT NULL,
  policy_version_id UNIQUEIDENTIFIER NOT NULL,
  payload_hash      CHAR(64) NOT NULL,
  result            VARCHAR(20) NOT NULL,
  flags             NVARCHAR(MAX) NOT NULL DEFAULT '[]',
  evidence          NVARCHAR(MAX) NULL,
  checked_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_policy_checks PRIMARY KEY (check_id),
  CONSTRAINT UQ_pc_action_pv UNIQUE (action_id, policy_version_id),
  CONSTRAINT FK_pc_action_hash FOREIGN KEY (action_id, payload_hash) REFERENCES shap.action_requests(action_id, payload_hash),
  CONSTRAINT FK_pc_pv FOREIGN KEY (policy_version_id) REFERENCES shap.policy_versions(policy_version_id),
  CONSTRAINT CK_pc_result CHECK (result IN ('pass','fail','warn')),
  CONSTRAINT CK_pc_flags CHECK (ISJSON(flags)=1),
  CONSTRAINT CK_pc_ev CHECK (evidence IS NULL OR ISJSON(evidence)=1)
);

CREATE TABLE shap.policy_bindings (
  binding_id        UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id      UNIQUEIDENTIFIER NOT NULL,
  policy_version_id UNIQUEIDENTIFIER NOT NULL,
  connection_id     UNIQUEIDENTIFIER NULL,
  applies_to        VARCHAR(20) NOT NULL,
  conditions        NVARCHAR(MAX) NULL,
  enabled           BIT NOT NULL DEFAULT 1,
  created_at        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_policy_bindings PRIMARY KEY (binding_id),
  CONSTRAINT FK_pb_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_pb_pv FOREIGN KEY (policy_version_id) REFERENCES shap.policy_versions(policy_version_id),
  CONSTRAINT FK_pb_conn FOREIGN KEY (workspace_id, connection_id) REFERENCES shap.integration_connections(workspace_id, connection_id),
  CONSTRAINT CK_pb_applies CHECK (applies_to IN ('all_actions','tool','connection','destination')),
  CONSTRAINT CK_pb_cond CHECK (conditions IS NULL OR ISJSON(conditions)=1)
);

CREATE TABLE shap.approval_gates (
  gate_id            UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  action_id          UNIQUEIDENTIFIER NOT NULL,
  required_approvals INT NOT NULL DEFAULT 1,
  status             VARCHAR(20) NOT NULL DEFAULT 'pending',
  expires_at         DATETIME2(3) NOT NULL,
  opened_at          DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  closed_at          DATETIME2(3) NULL,
  CONSTRAINT PK_approval_gates PRIMARY KEY (gate_id),
  CONSTRAINT UQ_gates_action UNIQUE (action_id),
  CONSTRAINT UQ_gates_id_action UNIQUE (gate_id, action_id),
  CONSTRAINT FK_ag_action FOREIGN KEY (action_id) REFERENCES shap.action_requests(action_id),
  CONSTRAINT CK_ag_req CHECK (required_approvals >= 1),
  CONSTRAINT CK_ag_status CHECK (status IN ('pending','approved','denied','expired','void'))
);

CREATE TABLE shap.approval_decisions (
  decision_id      UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  gate_id          UNIQUEIDENTIFIER NOT NULL,
  approver_user_id UNIQUEIDENTIFIER NOT NULL,
  payload_hash     CHAR(64) NOT NULL,
  decision         VARCHAR(10) NOT NULL,
  reason           NVARCHAR(1000) NULL,
  decided_at       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_approval_decisions PRIMARY KEY (decision_id),
  CONSTRAINT UQ_decisions_gate_user UNIQUE (gate_id, approver_user_id),
  CONSTRAINT FK_adc_gate FOREIGN KEY (gate_id) REFERENCES shap.approval_gates(gate_id),
  CONSTRAINT FK_adc_user FOREIGN KEY (approver_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_adc_decision CHECK (decision IN ('approve','deny'))
);

CREATE TABLE shap.dispatches (
  dispatch_id     UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  action_id       UNIQUEIDENTIFIER NOT NULL,
  gate_id         UNIQUEIDENTIFIER NOT NULL,
  idempotency_key NVARCHAR(200) NOT NULL,
  payload_hash    CHAR(64) NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'queued',
  consumed_at     DATETIME2(3) NULL,
  created_at      DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_dispatches PRIMARY KEY (dispatch_id),
  CONSTRAINT UQ_disp_action UNIQUE (action_id),
  CONSTRAINT UQ_disp_gate UNIQUE (gate_id),
  CONSTRAINT UQ_disp_idem UNIQUE (idempotency_key),
  CONSTRAINT FK_disp_gate_action FOREIGN KEY (gate_id, action_id) REFERENCES shap.approval_gates(gate_id, action_id),
  CONSTRAINT FK_disp_action_hash FOREIGN KEY (action_id, payload_hash) REFERENCES shap.action_requests(action_id, payload_hash),
  CONSTRAINT CK_disp_status CHECK (status IN ('queued','sending','succeeded','failed','unknown'))
);

CREATE TABLE shap.dispatch_attempts (
  dispatch_attempt_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  dispatch_id         UNIQUEIDENTIFIER NOT NULL,
  attempt_no          INT NOT NULL,
  status              VARCHAR(20) NOT NULL DEFAULT 'sending',
  provider_receipt    NVARCHAR(1000) NULL,
  http_status         INT NULL,
  error               NVARCHAR(MAX) NULL,
  started_at          DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  finished_at         DATETIME2(3) NULL,
  CONSTRAINT PK_dispatch_attempts PRIMARY KEY (dispatch_attempt_id),
  CONSTRAINT UQ_da_no UNIQUE (dispatch_id, attempt_no),
  CONSTRAINT FK_da_disp FOREIGN KEY (dispatch_id) REFERENCES shap.dispatches(dispatch_id),
  CONSTRAINT CK_da_status CHECK (status IN ('sending','succeeded','failed','unknown')),
  CONSTRAINT CK_da_err CHECK (error IS NULL OR ISJSON(error)=1)
);

CREATE TABLE shap.audit_events (
  audit_event_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  workspace_id   UNIQUEIDENTIFIER NOT NULL,
  actor_user_id  UNIQUEIDENTIFIER NULL,
  event_type     VARCHAR(100) NOT NULL,
  sequence_no    BIGINT NOT NULL,
  trace_id       VARCHAR(64) NOT NULL,
  details        NVARCHAR(MAX) NOT NULL DEFAULT '{}',
  occurred_at    DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
  previous_hash  CHAR(64) NULL,
  event_hash     CHAR(64) NOT NULL,
  CONSTRAINT PK_audit_events PRIMARY KEY (audit_event_id),
  CONSTRAINT UQ_audit_ws_seq UNIQUE (workspace_id, sequence_no),
  CONSTRAINT FK_aud_ws FOREIGN KEY (workspace_id) REFERENCES shap.workspaces(workspace_id),
  CONSTRAINT FK_aud_actor FOREIGN KEY (actor_user_id) REFERENCES shap.users(user_id),
  CONSTRAINT CK_aud_details CHECK (ISJSON(details)=1)
);
CREATE INDEX IX_audit_trace ON shap.audit_events(trace_id);

CREATE TABLE shap.audit_subjects (
  audit_subject_id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID(),
  audit_event_id   UNIQUEIDENTIFIER NOT NULL,
  action_id        UNIQUEIDENTIFIER NULL,
  gate_id          UNIQUEIDENTIFIER NULL,
  dispatch_id      UNIQUEIDENTIFIER NULL,
  run_id           UNIQUEIDENTIFIER NULL,
  step_id          UNIQUEIDENTIFIER NULL,
  CONSTRAINT PK_audit_subjects PRIMARY KEY (audit_subject_id),
  CONSTRAINT FK_as_event FOREIGN KEY (audit_event_id) REFERENCES shap.audit_events(audit_event_id),
  CONSTRAINT FK_as_action FOREIGN KEY (action_id) REFERENCES shap.action_requests(action_id),
  CONSTRAINT FK_as_gate FOREIGN KEY (gate_id) REFERENCES shap.approval_gates(gate_id),
  CONSTRAINT FK_as_disp FOREIGN KEY (dispatch_id) REFERENCES shap.dispatches(dispatch_id),
  CONSTRAINT FK_as_run FOREIGN KEY (run_id) REFERENCES shap.mission_runs(run_id),
  CONSTRAINT FK_as_step FOREIGN KEY (step_id) REFERENCES shap.execution_steps(step_id),
  CONSTRAINT CK_as_one CHECK (
    (CASE WHEN action_id   IS NULL THEN 0 ELSE 1 END
   + CASE WHEN gate_id     IS NULL THEN 0 ELSE 1 END
   + CASE WHEN dispatch_id IS NULL THEN 0 ELSE 1 END
   + CASE WHEN run_id      IS NULL THEN 0 ELSE 1 END
   + CASE WHEN step_id     IS NULL THEN 0 ELSE 1 END) = 1)
);
GO

/* ================= Supporting FK indexes ================= */
CREATE INDEX IX_memberships_user      ON shap.workspace_memberships(user_id);
CREATE INDEX IX_messages_author       ON shap.messages(author_user_id) WHERE author_user_id IS NOT NULL;
CREATE INDEX IX_models_active         ON shap.models(modality) WHERE is_active = 1;
CREATE INDEX IX_steps_run_status      ON shap.execution_steps(run_id, status);
CREATE INDEX IX_tool_calls_tool       ON shap.tool_calls(tool_id);
CREATE INDEX IX_media_jobs_ws_status  ON shap.media_jobs(workspace_id, status);
CREATE INDEX IX_actions_ws_status     ON shap.action_requests(workspace_id, status);
CREATE INDEX IX_actions_call          ON shap.action_requests(tool_call_id);
CREATE INDEX IX_gates_pending         ON shap.approval_gates(expires_at) WHERE status='pending';
CREATE INDEX IX_dispatch_status       ON shap.dispatches(status) WHERE status IN ('queued','sending','unknown');
CREATE INDEX IX_audit_subjects_event  ON shap.audit_subjects(audit_event_id);
GO

/* ================= Integrity triggers ================= */
-- Append-only ledgers
CREATE TRIGGER shap.trg_audit_events_immutable ON shap.audit_events INSTEAD OF UPDATE, DELETE AS
BEGIN SET NOCOUNT ON; THROW 51000,'audit_events is append-only',1; END;
GO
CREATE TRIGGER shap.trg_run_events_immutable ON shap.run_events INSTEAD OF UPDATE, DELETE AS
BEGIN SET NOCOUNT ON; THROW 51001,'run_events is append-only',1; END;
GO
CREATE TRIGGER shap.trg_approval_decisions_immutable ON shap.approval_decisions INSTEAD OF UPDATE, DELETE AS
BEGIN SET NOCOUNT ON; THROW 51002,'approval_decisions is append-only',1; END;
GO
-- Published policy versions immutable
CREATE TRIGGER shap.trg_policy_versions_immutable ON shap.policy_versions AFTER UPDATE AS
BEGIN SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM deleted WHERE published_at IS NOT NULL)
     THROW 51003,'Published policy_versions are immutable',1;
END;
GO
-- Published agent versions immutable
CREATE TRIGGER shap.trg_agent_versions_immutable ON shap.agent_versions AFTER UPDATE AS
BEGIN SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM deleted WHERE published_at IS NOT NULL)
     THROW 51004,'Published agent_versions are immutable',1;
END;
GO
-- Action payload immutable
CREATE TRIGGER shap.trg_action_payload_immutable ON shap.action_requests AFTER UPDATE AS
BEGIN SET NOCOUNT ON;
  IF UPDATE(payload) OR UPDATE(payload_hash)
     THROW 51005,'action_requests payload is immutable; create a new revision',1;
END;
GO
-- membership_roles: role & membership must be in same workspace (system roles with NULL ws allowed)
CREATE TRIGGER shap.trg_membership_roles_ws ON shap.membership_roles AFTER INSERT, UPDATE AS
BEGIN SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM inserted i
             JOIN shap.workspace_memberships m ON m.membership_id=i.membership_id
             JOIN shap.roles r ON r.role_id=i.role_id
             WHERE r.workspace_id IS NOT NULL AND r.workspace_id <> m.workspace_id)
     THROW 51006,'Role and membership must belong to the same workspace',1;
END;
GO
-- dispatch: gate must be approved & unexpired, hash must match
CREATE TRIGGER shap.trg_dispatch_gate_valid ON shap.dispatches AFTER INSERT AS
BEGIN SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM inserted i JOIN shap.approval_gates g ON g.gate_id=i.gate_id
             WHERE g.status <> 'approved' OR g.expires_at < SYSUTCDATETIME())
     THROW 51007,'Gate must be approved and unexpired',1;
END;
GO
-- step_dependencies: same run
CREATE TRIGGER shap.trg_step_deps_same_run ON shap.step_dependencies AFTER INSERT, UPDATE AS
BEGIN SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM inserted i
             JOIN shap.execution_steps a ON a.step_id=i.step_id
             JOIN shap.execution_steps b ON b.step_id=i.depends_on_step_id
             WHERE a.run_id <> b.run_id)
     THROW 51008,'Dependencies must be within the same run',1;
END;
GO
-- media_selections: variation must be ready
CREATE TRIGGER shap.trg_media_selection_ready ON shap.media_selections AFTER INSERT, UPDATE AS
BEGIN SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM inserted i JOIN shap.media_variations v ON v.variation_id=i.variation_id
             WHERE v.status <> 'ready')
     THROW 51009,'Selected variation must be ready',1;
END;
GO

/* ================= Seed data ================= */
INSERT shap.permissions (code, resource, action, description) VALUES
 ('workspace.manage','workspace','manage',N'Manage workspace settings'),
 ('member.invite','member','invite',N'Invite members'),
 ('agent.manage','agent','manage',N'Create and publish agents'),
 ('mission.run','mission','run',N'Start and control missions'),
 ('mission.takeover','mission','takeover',N'Take over / rollback runs'),
 ('dispatch.approve','dispatch','approve',N'Approve external writes'),
 ('policy.manage','policy','manage',N'Manage safety policies'),
 ('asset.manage','asset','manage',N'Manage assets and collections'),
 ('audit.read','audit','read',N'Read audit log');

INSERT shap.roles (workspace_id, name, description, is_system) VALUES
 (NULL,N'owner',N'Full control',1),(NULL,N'admin',N'Administrative',1),
 (NULL,N'member',N'Standard member',1),(NULL,N'approver',N'Can approve external writes',1);

INSERT shap.role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id FROM shap.roles r CROSS JOIN shap.permissions p WHERE r.name IN (N'owner');
INSERT shap.role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id FROM shap.roles r JOIN shap.permissions p
  ON p.code IN ('member.invite','agent.manage','mission.run','mission.takeover','asset.manage','audit.read') WHERE r.name=N'admin';
INSERT shap.role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id FROM shap.roles r JOIN shap.permissions p
  ON p.code IN ('mission.run','asset.manage') WHERE r.name=N'member';
INSERT shap.role_permissions (role_id, permission_id)
SELECT r.role_id, p.permission_id FROM shap.roles r JOIN shap.permissions p
  ON p.code IN ('dispatch.approve','audit.read') WHERE r.name=N'approver';

INSERT shap.model_providers (code,name,api_base_url) VALUES
 ('anthropic',N'Anthropic',N'https://api.anthropic.com'),
 ('flux',N'Black Forest Labs (FLUX)',N'https://api.bfl.ai');
INSERT shap.models (provider_id, model_key, display_name, modality, context_window)
SELECT provider_id,'claude-3-5-sonnet',N'Claude 3.5 Sonnet','text',200000 FROM shap.model_providers WHERE code='anthropic';
INSERT shap.models (provider_id, model_key, display_name, modality)
SELECT provider_id,'flux-1-pro',N'FLUX.1 Pro','image' FROM shap.model_providers WHERE code='flux';

INSERT shap.tools (code,name,input_schema,output_schema,is_external,is_write) VALUES
 ('web_scrape',N'Web scrape','{"type":"object"}','{"type":"object"}',1,0),
 ('llm_extract',N'LLM extraction','{"type":"object"}','{"type":"object"}',0,0),
 ('python_sandbox',N'Python sandbox','{"type":"object"}','{"type":"object"}',0,0),
 ('gdrive_write',N'Google Drive write','{"type":"object"}','{"type":"object"}',1,1),
 ('slack_dispatch',N'Slack dispatch','{"type":"object"}','{"type":"object"}',1,1);
GO
PRINT 'Shap schema created: 57 tables.';



