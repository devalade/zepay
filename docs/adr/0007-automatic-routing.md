# Routing is automatic: no merchant rules or fixed splits

Supersedes 0003. Zepay picks the provider account itself.
1. It keeps the accounts that can take the payment: enabled, circuit breaker closed, and supporting the payment's method, currency and country.
2. It ranks them by success-rate learning. When the merchant chose "Balanced", it also weighs cost (rule 23).
3. It fails over down that list on retryable failures.
Merchants no longer write rules or fixed splits. Those rules encoded guesses that the attempt data already answers better, and a stale rule quietly beat the more reliable account. The only manual control left is turning a provider account on or off. We give up forcing a provider for contract or volume reasons; if a merchant needs that, it comes back as a per-account preference, not a rule builder. Routing stays a pure function with an injected random source, and every attempt still stores its routing reason.
