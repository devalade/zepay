CREATE TABLE merchants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  country TEXT NOT NULL DEFAULT 'NG',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  prefix TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE UNIQUE INDEX api_keys_hash ON api_keys (key_hash);

CREATE TABLE connector_accounts (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  connector TEXT NOT NULL,
  label TEXT,
  status TEXT NOT NULL,
  credentials_sealed TEXT NOT NULL,
  credentials_key_version INTEGER NOT NULL DEFAULT 1,
  capabilities_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX connector_accounts_merchant ON connector_accounts (merchant_id, created_at);

CREATE TABLE routing_configs (
  merchant_id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  state TEXT NOT NULL,
  connector_account_id TEXT,
  amount_minor TEXT NOT NULL,
  currency TEXT NOT NULL,
  capture_mode TEXT NOT NULL,
  intent_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX payments_merchant_created ON payments (merchant_id, created_at DESC, id DESC);

CREATE TABLE refunds (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  intent_id TEXT NOT NULL,
  state TEXT NOT NULL,
  amount_minor TEXT NOT NULL,
  currency TEXT NOT NULL,
  refund_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (intent_id) REFERENCES payments (id)
);

CREATE INDEX refunds_intent ON refunds (intent_id);

CREATE TABLE ledger_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  intent_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  account TEXT NOT NULL,
  direction TEXT NOT NULL,
  amount_minor TEXT NOT NULL,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX ledger_intent ON ledger_entries (intent_id);
CREATE INDEX ledger_merchant_account ON ledger_entries (merchant_id, account);

CREATE TABLE payment_events (
  intent_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  event_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  event_json TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  PRIMARY KEY (intent_id, sequence)
);

CREATE INDEX payment_events_merchant ON payment_events (merchant_id, occurred_at DESC);

CREATE TABLE idempotency_keys (
  merchant_id TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (merchant_id, key)
);

CREATE TABLE webhook_endpoints (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT,
  events_json TEXT NOT NULL,
  status TEXT NOT NULL,
  secret TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX webhook_endpoints_merchant ON webhook_endpoints (merchant_id, created_at);

CREATE TABLE webhook_deliveries (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  endpoint_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (endpoint_id) REFERENCES webhook_endpoints (id)
);

CREATE INDEX webhook_deliveries_endpoint ON webhook_deliveries (endpoint_id, created_at);
