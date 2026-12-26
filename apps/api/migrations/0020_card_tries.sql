-- One row for each live card payment a shopper tried. How it ended is read from
-- the payment, so it is written down once. Rows are kept for two days.
CREATE TABLE card_tries (
  payment_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  card TEXT,
  address TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX card_tries_recent ON card_tries (merchant_id, created_at);

CREATE INDEX card_tries_age ON card_tries (created_at);
