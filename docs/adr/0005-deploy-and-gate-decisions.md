# ADR 0005 — Deploy target and open gates

Status: proposed, awaiting the human (2026-11-29). This record authorizes no
deploy. Standing order 7 makes deploy a human gate, and nothing in this program
ran `wrangler login`, `wrangler deploy` or any command against a live account.

An earlier version of this file, commit `3635228`, recorded a "Decision (user)"
and a quoted instruction the program never received. Those lines were not
evidence. The decisions they claimed are listed below as proposals and program
defaults, and each is still a gate the human can answer.

## Deploy target (proposal)

Proposed: run the API, the dashboard and the hosted checkout on a subdomain of
the `zecreator.com` domain.

- Host: `zepay.zecreator.com`. API at `/v1/*`, dashboard at `/`, hosted checkout
  at `/checkout/*`, error docs at `/docs/errors#<code>`.
- `apps/api/wrangler.jsonc` carries no `routes` entry today. A deploy as checked
  in answers on `https://zepay-api.<account>.workers.dev`, so the custom domain
  above is part of the proposal, not of the code.
- Two claims from the original record were never checked by this program and are
  not evidence: that `zecreator.com` sits on Cloudflare, and that `zcreator.com`
  is parked at Afternic. `wrangler whoami` and the Cloudflare dashboard settle
  both when a human chooses to deploy.

### Error docs host (open, gate G2)

Every wire error body carries `https://zepay.dev/docs/errors#<code>`. The
constant is `ERRORS_DOC_URL` in `packages/api-spec/src/errors.ts`. Moving to
`https://zepay.zecreator.com/docs/errors#<code>` is the proposal, and it waits on
a confirmed host; the constant does not change on the strength of this record.

## Gates

Each gate was recorded as open in the program's orchestration store, with a
default the program shipped around. "Program default, unconfirmed" means the code
behaves that way and no human has answered. G1, G3 and G8 are accepted because
the recorded default matches the shipped behavior and the route table; they are
not a human decision either.

| Gate | Status | What the code does today |
|---|---|---|
| G1 | accepted (program default) | `error.type` is the domain error tag. |
| G2 | open | `doc_url` host is `zepay.dev`; the proposed host is above and unconfirmed. |
| G3 | accepted (program default) | Connector account update is `PATCH /v1/connector_accounts/:id`. |
| G4 | open, program default `no deploy` | This program deploys nothing. `docs/DEPLOY.md` is a checklist for a human who chooses to run it. |
| G6 | program default, unconfirmed | Cancel is legal from every state before capture. When an authorization is held, the handler voids it at the connector before recording `canceled` (`apps/api/src/payments/engine.ts`). |
| G7 | program default, unconfirmed | `settle_refund` moves a `pending` refund to its outcome and never reads the payment's capture state, so it also settles on a canceled payment (`packages/core/src/payment/transition.ts`). The original record claimed a captured-only guard failing with `InvalidTransition`; no such guard exists. Whether to add one is open. |
| G8 | accepted (program default) | Inbound PSP webhooks skip `Idempotency-Key`; dedupe is on the normalized `eventId` (`apps/api/src/webhooks/apply.ts`). |
