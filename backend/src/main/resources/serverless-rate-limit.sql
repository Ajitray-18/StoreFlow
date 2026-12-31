-- Additive, no changes to existing StoreFlow records. Execute in the target
-- StoreFlow SQL database after a verified backup. This is required for auth.
CREATE TABLE IF NOT EXISTS sf_serverless_limits (
  rate_key VARCHAR(64) NOT NULL,
  window_start BIGINT NOT NULL,
  hits INT NOT NULL,
  PRIMARY KEY (rate_key, window_start)
);
