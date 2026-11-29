CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  price_id TEXT NOT NULL,
  subscriber_email TEXT NOT NULL,
  state TEXT NOT NULL,
  amount_minor TEXT NOT NULL,
  currency TEXT NOT NULL,
  interval TEXT NOT NULL,
  anchor_at TEXT NOT NULL,
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  period_index INTEGER NOT NULL,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  method_kind TEXT NOT NULL,
  card_token TEXT,
  first_payment_id TEXT,
  grace_ends_at TEXT,
  last_renewal_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id),
  FOREIGN KEY (product_id) REFERENCES products (id),
  FOREIGN KEY (price_id) REFERENCES prices (id)
);

CREATE INDEX subscriptions_merchant_state ON subscriptions (merchant_id, state, created_at DESC);
CREATE INDEX subscriptions_due ON subscriptions (state, current_period_end);
CREATE INDEX subscriptions_payment ON subscriptions (first_payment_id);

CREATE TABLE subscription_periods (
  subscription_id TEXT NOT NULL,
  period_index INTEGER NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  state TEXT NOT NULL,
  payment_id TEXT,
  PRIMARY KEY (subscription_id, period_index),
  FOREIGN KEY (subscription_id) REFERENCES subscriptions (id)
);

CREATE INDEX subscription_periods_payment ON subscription_periods (payment_id);

CREATE TABLE subscription_renewals (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL,
  period_index INTEGER NOT NULL,
  attempt INTEGER NOT NULL,
  state TEXT NOT NULL,
  payment_id TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (subscription_id) REFERENCES subscriptions (id)
);

CREATE INDEX subscription_renewals_subscription
  ON subscription_renewals (subscription_id, created_at DESC);

CREATE TABLE subscription_reminders (
  subscription_id TEXT NOT NULL,
  period_index INTEGER NOT NULL,
  kind TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (subscription_id, period_index, kind),
  FOREIGN KEY (subscription_id) REFERENCES subscriptions (id)
);

CREATE TABLE webhook_events (
  event_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  type TEXT NOT NULL,
  data_json TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);

CREATE INDEX webhook_events_merchant ON webhook_events (merchant_id, occurred_at DESC);
