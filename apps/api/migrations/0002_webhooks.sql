CREATE TABLE payment_references (
  connector_account_id TEXT NOT NULL,
  reference TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (connector_account_id, reference)
);

CREATE INDEX payment_references_payment ON payment_references (payment_id);

ALTER TABLE webhook_deliveries ADD COLUMN replay_of TEXT;
ALTER TABLE webhook_deliveries ADD COLUMN request_key TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX webhook_deliveries_request_key
  ON webhook_deliveries (endpoint_id, request_key)
  WHERE request_key <> '';

CREATE UNIQUE INDEX webhook_deliveries_original
  ON webhook_deliveries (endpoint_id, event_id)
  WHERE replay_of IS NULL;
