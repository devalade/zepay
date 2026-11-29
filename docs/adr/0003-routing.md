# Routing is a pure function: rules, split, success-rate learning, failover

Routing runs in a fixed order: eligibility, merchant rules, fixed split, success-rate learning (Thompson sampling), then failover on retryable failures only, with a circuit breaker per provider account. It is pure, with an injected random source, so every decision is reproducible and stored as a routing reason. We chose a learning router over static priority lists, because provider quality changes by currency, country and hour.
