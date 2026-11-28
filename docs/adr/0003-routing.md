# ADR 0003 — Routing: rules → split → bandit → cascade

Status: accepted (2026-11-28)

Routing is a pure function in `packages/core` with an injected random source.
Order: eligibility → merchant rules → weighted split → Thompson-sampling
success-rate bandit → cascade on retryable failure → per-account circuit
breaker. Each attempt stores its `RoutingDecision` so "why this connector" is
always answerable. Stats live in a per-merchant `RouterStatsDO`.
