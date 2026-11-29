CREATE TABLE exchange_rates (
  as_of TEXT PRIMARY KEY,
  base TEXT NOT NULL,
  rates_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE INDEX exchange_rates_fetched ON exchange_rates (fetched_at DESC);
