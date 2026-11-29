# One Durable Object per payment

Each payment lives in its own SQLite Durable Object, which holds its events, attempts and idempotency records and is the single writer for that payment. We chose this over D1 row locking, so idempotency is exact under concurrency and the payment state is a fold over its own event log. D1 holds only read models and merchant configuration.
