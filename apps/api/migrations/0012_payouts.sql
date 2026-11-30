CREATE TABLE payouts (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  state TEXT NOT NULL,
  amount_minor TEXT NOT NULL,
  currency TEXT NOT NULL,
  recipient_name TEXT,
  phone_number TEXT NOT NULL,
  network TEXT NOT NULL,
  country TEXT NOT NULL,
  reason TEXT,
  failure_reason TEXT,
  fee_minor TEXT,
  fee_currency TEXT,
  fee_source TEXT,
  payout_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX payouts_merchant_created ON payouts (merchant_id, created_at DESC, id DESC);

CREATE INDEX payouts_state ON payouts (state, updated_at);

CREATE TABLE payout_idempotency (
  merchant_id TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  payout_id TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (merchant_id, key)
);

CREATE TABLE payout_references (
  connector_account_id TEXT NOT NULL,
  reference TEXT NOT NULL,
  payout_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (connector_account_id, reference)
);

CREATE INDEX payout_references_payout ON payout_references (payout_id);
