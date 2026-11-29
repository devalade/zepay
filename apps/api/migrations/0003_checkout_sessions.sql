CREATE TABLE checkout_sessions (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id),
  FOREIGN KEY (payment_id) REFERENCES payments (id)
);

CREATE UNIQUE INDEX checkout_sessions_idempotency
  ON checkout_sessions (merchant_id, idempotency_key);

CREATE INDEX checkout_sessions_payment ON checkout_sessions (payment_id);
