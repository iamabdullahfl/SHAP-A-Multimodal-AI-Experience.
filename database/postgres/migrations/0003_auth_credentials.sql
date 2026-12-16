CREATE TABLE IF NOT EXISTS shap.auth_credentials (
  user_id UUID PRIMARY KEY REFERENCES shap.users(user_id),
  password_hash VARCHAR(255) NOT NULL,
  password_updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  password_reset_token_hash CHAR(64),
  password_reset_expires_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_auth_credentials_reset_pair CHECK (
    (password_reset_token_hash IS NULL AND password_reset_expires_at IS NULL)
    OR (password_reset_token_hash IS NOT NULL AND password_reset_expires_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_auth_credentials_reset_token
  ON shap.auth_credentials(password_reset_token_hash)
  WHERE password_reset_token_hash IS NOT NULL;
