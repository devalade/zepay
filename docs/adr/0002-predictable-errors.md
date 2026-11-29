# Errors are a closed, published list

Every outcome maps to one tagged error in a closed union, each with a public code, an HTTP status, and a retryable flag. Each provider response is mapped through a table with one test per row. Defects become `internal_error` with a trace ID, only at the HTTP edge. We chose this over passing provider errors through, because routing, failover and merchant messaging all depend on knowing exactly which failures are safe to retry.
