-- Routing is automatic: merchants no longer write rules or fixed splits, and
-- learning settings are fixed in core. Drop the old tables where an earlier
-- schema created them and strip the retired keys from stored configs, so a
-- config saved before this change still decodes.
DROP TABLE IF EXISTS routing_rules;
DROP TABLE IF EXISTS routing_splits;

UPDATE routing_configs
SET config_json = json_remove(config_json, '$.rules', '$.split', '$.bandit')
WHERE json_valid(config_json) = 1;
