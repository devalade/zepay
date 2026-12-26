# Zepay — agent guide

Read `CONTEXT.md` first. It defines the business language and rules. Use its
terms in code names, UI copy, and commit messages. `docs/adr/` holds the few
decisions that are hard to reverse, and `docs/SPEC.md` holds the product scope.

Zepay is for solo sellers and small teams first (ADR 0011). When a choice helps them and a bigger business differently, choose for them.

## Skills to load

Load the skill before the matching work. Skills live in `~/.agents/skills/<name>/SKILL.md`
unless a path is given.

| Work | Skill |
|---|---|
| Any TypeScript or Effect code | `coding-standards`, `code-like-alade` |
| Worker, bindings, queues, crons | `workers-best-practices`, `cloudflare` |
| Durable Objects (payment, vault, router stats) | `durable-objects` |
| Local Worker tooling, D1 commands | `wrangler` |
| Portal and checkout UI | `frontend-design`, `emil-design-eng`, `/Users/macuser/Works/skills/premium-ui/SKILL.md` |
| Domain terms, new business rules, ADRs | `grill-with-docs` (update `CONTEXT.md` inline; ADR only if hard to reverse, surprising, and a real trade-off) |
| Structure and refactors | `improve-codebase-architecture` |
| Lint setup or upgrades | `agentic-alade` (lint section) |
| Before commit | `deslop`, `no-comments` |
| Delegating a coding task | `factory` (roles: `setup-factory`) |

Library docs ship in `node_modules`. Read them before using the library, and verify every import exists:
`effect/AGENTS.md`, `@effect/platform-cloudflare/AGENTS.md`,
and `alchemy` / `@alchemy.run/cloudflare` (plus https://alchemy.run/llms.txt). Effect is v4.
v3 APIs and docs are wrong here.

## Hard rules

- Errors: only the tagged errors in `packages/domain/src/errors`. No `throw`, no `any`, no `as`, no `!`, no untyped catch-alls. Switches over unions are exhaustive.
- Money is a whole number of minor units. No floats.
- `packages/domain` and `packages/core` are pure. No Cloudflare imports, no `Date.now()`, no `Math.random()`. Use `Clock` and the injected random source.
- No secret key in browser code or build output. No real secrets in the repo.
- Lint is Oxlint with `@cloudflare/oxlint-config`. Never disable or weaken a rule to pass.
- Tests make no network calls. Assert behavior, not internals.

## How work gets done

- Tasks run through Factory. The Claude Code session leads: it sets the scope and the check, reviews
  every diff, verifies and deploys. Code is written by one worker at a time, one bounded slice each:
  `factory worker "goal, owned paths, constraints, check"` from the repo root. `factory show` prints the roles.
- Done means `pnpm check` is green (lint, typecheck, tests) and the work is in atomic commits on `main`.
  Paste the tail of `pnpm check` in your report.
- UI work also needs screenshots at 390 and 1440 wide, reviewed before you call it done.
- Deploy: `pnpm deploy:dev` / `pnpm deploy` (Alchemy). See `docs/DEPLOY.md`.

## The redesign

Owner's decision, 26 December 2026: "redesign everything. Every pages."

- Check a section's flow before drawing it: walk it as a real merchant and as a shopper, write what is wrong in `docs/FLOWS.md`, fix the flow, then design the page. A page is not redesigned while its flow is wrong.
- The interface is rebuilt in React with ReUI (ADR 0008). Owner, 26 December 2026: "some interaction act weirdo. That's the reason why I ask you to redo with REUI". The "Routes" look is dropped: "Can you change the UI direction plz ?"
- The new direction is the owner's, 26 December 2026: "i love the new direction. continue and finish thing". It lives in
  `apps/console`. What it is:
  a soft grey frame with the menu on it and the work on one white sheet; every page opens with a two-line sentence, the fact
  dark and the next thing to know faint; money is the largest thing, its currency small; a record opens beside its list, and
  as a full sheet on a phone; eight menu entries (Home, Payments, Products, Subscriptions, Payouts, Providers, Developers,
  Settings), with refunds inside Payments, reconciliation inside Payouts, routing inside Providers, and keys, webhooks and
  errors inside Developers. No blur behind a sheet or dialog.
- Look at references before each section: Polar, Lemon Squeezy, Creem, Dodo Payments, and any better one outside that list. Take what works, never copy a screen.
- The SDK is part of the product and gets the same care. The bar: "smooth, the best one that any developer has ever seen. Better than Polar."

## UI copy

Write for the merchant or the shopper, never about the implementation. No subtitles that explain URLs, paging, schemas, the API/SDK, sessions or storage. Most section headers need no subtitle. Errors say what happened and what to do next, plus a trace ID for support. Empty states are one line and one action.

## One place per thing

Every action and every fact appears in exactly one place in the UI. Before adding a button, link, card or stat, check that it doesn't already exist elsewhere. If it does, link to that place or leave it out. Don't add extra features or helper surfaces beyond the request.

## Forms live in sheets

A page shows records, not open forms. Every create or edit form opens in a sheet from a button on the page ("Add endpoint", "Add account", "Edit fraud rules"). A filter or search bar is not a form and stays on the page.

## Things show their icon

Every provider, mobile money network, payment method and event shows its icon beside its name, wherever the name appears. Provider and network marks are the real logos, taken from an official source with the source recorded. Never draw an imitation logo; when no official logo is available, use a lettered tile.

## Adding a provider

Zepay integrates every provider itself. The merchant only pastes their keys. A provider is one folder in `packages/connectors/src/<kind>` that exports one definition: name, logo, credential fields, sandbox host, capabilities and the adapter. Adding it to the definitions list is the only other change. Every list of providers (API schemas, console, mock data) is derived from that list, and a shared conformance test runs against every definition.

## Control size

Inputs, selects and primary buttons are 36px tall (`--control`). Every other action (row actions, toolbar actions, copy, reveal, replay, edit, refresh) is a compact 28px icon button (`--control-sm`) with no visible label: an aria-label and a tooltip carry the name. Tabs and segmented controls are 28px too. A filter in a card header has no label above it and matches the header's buttons, so the header keeps its height.

A select looks and behaves like every other input: same height, border, padding, font size and weight. Its width comes from the layout, never from the selected text. A choice among more than three options with logos (mobile money networks) is a select with logos, not a grid of buttons. Its options show what they are, with the same icon rule as everywhere: a country shows its flag, a currency shows the flag of its country (a lettered tile for shared currencies such as XOF, XAF and EUR). Flags come from an official or open-licensed set with the source recorded.

## Colour

Zepay is Royal Blue on a light background: accent #014BAA, frame #EFF1F4, white surfaces. The owner chose blue over the green and the cream ("Like more the light background."), and the grey frame came with the direction they love. Blue marks what matters (primary buttons, links, the selected item, key numbers, bars); there are no large solid blue blocks. Every colour comes from a token in `packages/kit/src/tokens.css`; no hex or rgb values in app styles.
