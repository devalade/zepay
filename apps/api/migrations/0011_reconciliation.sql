CREATE TABLE reconciliation_runs (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  connector_account_id TEXT NOT NULL,
  day TEXT NOT NULL,
  state TEXT NOT NULL,
  phase TEXT NOT NULL,
  cursor TEXT,
  checked INTEGER NOT NULL DEFAULT 0,
  matched INTEGER NOT NULL DEFAULT 0,
  mismatches INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  UNIQUE (connector_account_id, day),
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX reconciliation_runs_merchant ON reconciliation_runs (merchant_id, started_at DESC, id DESC);

CREATE TABLE reconciliation_mismatches (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  connector_account_id TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  reference TEXT NOT NULL,
  payment_id TEXT,
  refund_id TEXT,
  zepay_json TEXT NOT NULL,
  provider_json TEXT NOT NULL,
  state TEXT NOT NULL,
  note TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (run_id, kind, subject, reference),
  FOREIGN KEY (run_id) REFERENCES reconciliation_runs (id)
);

CREATE INDEX reconciliation_mismatches_merchant
  ON reconciliation_mismatches (merchant_id, created_at DESC, id DESC);

CREATE INDEX reconciliation_mismatches_run ON reconciliation_mismatches (run_id, state);

CREATE TABLE refund_references (
  connector_account_id TEXT NOT NULL,
  reference TEXT NOT NULL,
  refund_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (connector_account_id, reference)
);

CREATE INDEX refund_references_payment ON refund_references (payment_id);
