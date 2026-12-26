-- What is known about a payment after it was taken: what the seller decided, and
-- whether the shopper's bank asked for the money back. The next payment with the
-- same card, phone or email is scored with it.
CREATE TABLE payment_verdicts (
  payment_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  card TEXT,
  card_token TEXT,
  phone TEXT,
  email TEXT,
  currency TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  -- 'fraud', 'refused' or 'approved'. The last two answer a held payment.
  seller TEXT,
  -- 'open' or 'lost'. A dispute the seller won leaves nothing.
  dispute TEXT,
  dispute_fraud INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX payment_verdicts_card ON payment_verdicts (merchant_id, mode, card);

CREATE INDEX payment_verdicts_token ON payment_verdicts (merchant_id, mode, card_token);

CREATE INDEX payment_verdicts_phone ON payment_verdicts (merchant_id, mode, phone);

CREATE INDEX payment_verdicts_email ON payment_verdicts (merchant_id, mode, email);
