CREATE TABLE checkouts (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  price_id TEXT,
  user_id TEXT NOT NULL,
  email TEXT,
  return_url TEXT,
  key_mode TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE UNIQUE INDEX checkouts_idempotency ON checkouts (merchant_id, idempotency_key);
