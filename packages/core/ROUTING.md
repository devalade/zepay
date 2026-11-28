# Routing candidate scores
- `score` is always the Thompson posterior sample for that account and routing key.
- For `bandit` it orders the candidates, except on an exploration draw, where the order is shuffled.
- For `rule`, `volume_split` and `only_eligible` the returned order is authoritative and `score` is informational.
- A UI must not read `score` as "why this rank"; `candidates[].reason` carries the strategy's own explanation.
