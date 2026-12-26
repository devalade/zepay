-- Everything that moves money belongs to test or to live. No live key was ever
-- issued before this, so what is stored is test.
ALTER TABLE connector_accounts ADD COLUMN mode TEXT NOT NULL DEFAULT 'test';

ALTER TABLE products ADD COLUMN mode TEXT NOT NULL DEFAULT 'test';

ALTER TABLE payouts ADD COLUMN key_mode TEXT NOT NULL DEFAULT 'test';

UPDATE payments SET key_mode = 'test' WHERE key_mode IS NULL;

-- The name a developer gave a product or a price in their own code.
ALTER TABLE products ADD COLUMN key TEXT;

ALTER TABLE prices ADD COLUMN key TEXT;

CREATE UNIQUE INDEX products_key ON products (merchant_id, mode, key) WHERE key IS NOT NULL;

-- A changed amount makes a new price under the same name, so only the active one holds it.
CREATE UNIQUE INDEX prices_key ON prices (product_id, key) WHERE key IS NOT NULL AND active = 1;
