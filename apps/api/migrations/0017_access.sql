-- What access is looked up by. Both are null on a row that does not say, and
-- such a row gives no access.
ALTER TABLE payments ADD COLUMN user_id TEXT;
ALTER TABLE payments ADD COLUMN key_mode TEXT;

UPDATE payments SET user_id = NULLIF(TRIM(json_extract(intent_json, '$.metadata.user_id')), '');

-- The mode of an older payment is known only when a payment page opened it.
UPDATE payments SET key_mode = (
  SELECT s.key_mode FROM checkout_sessions s WHERE s.payment_id = payments.id ORDER BY s.created_at DESC LIMIT 1
);

CREATE INDEX payments_user ON payments (merchant_id, user_id, key_mode) WHERE user_id IS NOT NULL;
