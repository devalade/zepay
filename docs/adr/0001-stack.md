# Cloudflare + Effect v4 + Effect UI

Zepay runs only on Cloudflare (Workers, Durable Objects, D1, KV, Queues, Workflows, R2, Analytics Engine), with Effect v4 on the backend and Effect UI (Elm-style, not React) for the portal and checkout. We chose one runtime and one effect system end to end over a mixed stack, so errors and schemas are shared types from the database to the screen. Swapping any of these would mean a rewrite.
