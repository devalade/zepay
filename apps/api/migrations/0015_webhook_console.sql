ALTER TABLE webhook_endpoints ADD COLUMN previous_secret TEXT;
ALTER TABLE webhook_endpoints ADD COLUMN previous_secret_expires_at TEXT;

ALTER TABLE webhook_deliveries ADD COLUMN last_status_code INTEGER;
ALTER TABLE webhook_deliveries ADD COLUMN last_response_excerpt TEXT;
ALTER TABLE webhook_deliveries ADD COLUMN last_attempt_at TEXT;
ALTER TABLE webhook_deliveries ADD COLUMN next_retry_at TEXT;

CREATE INDEX webhook_deliveries_endpoint_created
  ON webhook_deliveries (endpoint_id, created_at DESC);
