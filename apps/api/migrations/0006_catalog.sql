CREATE TABLE products (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);

CREATE INDEX products_merchant_created ON products (merchant_id, created_at DESC, id DESC);

CREATE TABLE prices (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  type TEXT NOT NULL,
  interval TEXT,
  main_currency TEXT NOT NULL,
  convert_other_currencies INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products (id)
);

CREATE INDEX prices_product ON prices (product_id, created_at, id);

CREATE TABLE currency_prices (
  price_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount_minor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (price_id, currency),
  FOREIGN KEY (price_id) REFERENCES prices (id)
);
