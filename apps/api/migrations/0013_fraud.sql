CREATE TABLE fraud_configs (
  merchant_id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE TABLE fraud_velocity (
  merchant_id TEXT NOT NULL,
  dimension TEXT NOT NULL,
  value TEXT NOT NULL,
  window_kind TEXT NOT NULL,
  window_start TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (merchant_id, dimension, value, window_kind, window_start),
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX fraud_velocity_lookup
  ON fraud_velocity (merchant_id, dimension, value, window_kind, window_start);
