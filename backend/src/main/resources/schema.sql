CREATE TABLE IF NOT EXISTS sf_accounts (
  account_id VARCHAR(36) PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  salt VARCHAR(64) NOT NULL,
  password_hash VARCHAR(128) NOT NULL
);
CREATE TABLE IF NOT EXISTS sf_workspaces (
  account_id VARCHAR(36) PRIMARY KEY,
  revision BIGINT NOT NULL,
  state_json LONGTEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES sf_accounts(account_id)
);
CREATE TABLE IF NOT EXISTS sf_sessions (
  token_hash VARCHAR(64) PRIMARY KEY,
  account_id VARCHAR(36) NOT NULL,
  expires_at BIGINT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES sf_accounts(account_id)
);
CREATE TABLE IF NOT EXISTS sf_verified_accounts (
  account_id VARCHAR(36) PRIMARY KEY,
  verified_at BIGINT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES sf_accounts(account_id)
);
CREATE TABLE IF NOT EXISTS sf_auth_codes (
  account_id VARCHAR(36) NOT NULL,
  purpose VARCHAR(12) NOT NULL,
  code_hash VARCHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  sent_at BIGINT NOT NULL,
  attempts INT NOT NULL,
  PRIMARY KEY(account_id,purpose),
  FOREIGN KEY (account_id) REFERENCES sf_accounts(account_id)
);
CREATE TABLE IF NOT EXISTS sf_stores (
  store_id VARCHAR(36) PRIMARY KEY,
  owner_id VARCHAR(36) NOT NULL,
  name VARCHAR(100) NOT NULL,
  is_default INT NOT NULL,
  FOREIGN KEY(owner_id) REFERENCES sf_accounts(account_id)
);
CREATE TABLE IF NOT EXISTS sf_store_data (
  store_id VARCHAR(36) PRIMARY KEY,
  revision BIGINT NOT NULL,
  state_json LONGTEXT NOT NULL,
  FOREIGN KEY(store_id) REFERENCES sf_stores(store_id)
);
CREATE TABLE IF NOT EXISTS sf_members (
  store_id VARCHAR(36) NOT NULL,
  account_id VARCHAR(36) NOT NULL,
  role_name VARCHAR(12) NOT NULL,
  PRIMARY KEY(store_id,account_id),
  FOREIGN KEY(store_id) REFERENCES sf_stores(store_id),
  FOREIGN KEY(account_id) REFERENCES sf_accounts(account_id)
);
CREATE TABLE IF NOT EXISTS sf_audit (
  audit_id VARCHAR(36) PRIMARY KEY,
  store_id VARCHAR(36) NOT NULL,
  actor_id VARCHAR(36) NOT NULL,
  action_name VARCHAR(60) NOT NULL,
  created_at BIGINT NOT NULL,
  FOREIGN KEY(store_id) REFERENCES sf_stores(store_id)
);
-- Additive shift records, independent of account or stock history.
CREATE TABLE IF NOT EXISTS sf_shifts (
  shift_id VARCHAR(36) PRIMARY KEY,
  store_id VARCHAR(36) NOT NULL,
  account_id VARCHAR(36) NOT NULL,
  started_at BIGINT NOT NULL,
  ended_at BIGINT NOT NULL,
  FOREIGN KEY(store_id) REFERENCES sf_stores(store_id),
  FOREIGN KEY(account_id) REFERENCES sf_accounts(account_id)
);
