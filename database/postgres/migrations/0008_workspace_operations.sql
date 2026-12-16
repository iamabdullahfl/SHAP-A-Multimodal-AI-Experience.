ALTER TABLE shap.workspace_invitations
  ADD COLUMN IF NOT EXISTS role_name VARCHAR(100) NOT NULL DEFAULT 'member';

CREATE TABLE IF NOT EXISTS shap.user_notifications (
  notification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES shap.workspaces(workspace_id),
  user_id UUID NOT NULL REFERENCES shap.users(user_id),
  event_type VARCHAR(100) NOT NULL,
  title VARCHAR(200) NOT NULL,
  body VARCHAR(1000),
  href VARCHAR(1000),
  source_key VARCHAR(200),
  read_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_user_notifications_user_time
  ON shap.user_notifications(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_notifications_source
  ON shap.user_notifications(user_id, source_key) WHERE source_key IS NOT NULL;
