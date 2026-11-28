# ADR 0005 — Deploy target and resolved gates

Status: accepted (2026-11-29)

## Deploy target

Decision (user): deploy on a subdomain of the user's zcreator domain.

- Host: `zepay.zecreator.com` (the `zecreator.com` zone is on Cloudflare;
  `zcreator.com` is parked at Afternic and not usable). Confirm the zone in
  `wrangler whoami` / the dashboard before the first deploy.
- API at `https://zepay.zecreator.com/v1/*`, dashboard at
  `https://zepay.zecreator.com/` , hosted checkout at
  `https://zepay.zecreator.com/checkout/*`, error docs at
  `https://zepay.zecreator.com/docs/errors#<code>`.
- Workers custom domain route in `wrangler.jsonc` (`routes` with
  `custom_domain: true`).
- Deploying is authorized once the API worker (U08) is verified; it still needs
  the human to run `wrangler login` once.

## Gates resolved (user: "move on with your take")

| Gate | Decision |
|---|---|
| G1 | `error.type` is the domain error tag. |
| G2 | `doc_url` host is `zepay.zecreator.com` (path `/docs/errors#<code>`), not `zepay.dev`. |
| G3 | Connector account update is `PATCH /v1/connector_accounts/:id`. |
| G4 | Deploy is in scope, to the host above, after U08 is verified. |
| G6 | Cancel after authorization is legal and voids the remaining hold. |
| G7 | **Changed from default:** a refund can only settle against a captured payment. `settle_refund` on a canceled (never captured) payment fails with `InvalidTransition`. |
| G8 | Inbound PSP webhooks are exempt from `Idempotency-Key`; dedupe is on the normalized `eventId`. |
