ALTER TABLE api_keys ADD COLUMN mode TEXT NOT NULL DEFAULT 'test';

CREATE INDEX api_keys_merchant_created ON api_keys (merchant_id, created_at DESC, id DESC);

ALTER TABLE checkout_sessions ADD COLUMN key_mode TEXT NOT NULL DEFAULT 'test';
