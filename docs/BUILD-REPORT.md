# Build report

Zepay was built by one OpenCode coordinator session running pstack's Orchestrate
playbook over the Unit DAG in `docs/PHASES.md`. Code was written only by
`poteto-agent` workers (opencode-go/deepseek-v4.1-flash), verification ran
read-only on `poteto-judge`, and the coordinator only wrote briefs, landed
verified branches, and kept the frontier green. No remote, no PRs, no deploys.

Date: 29 November 2026. Base commit `203a243`, final commit on `main`:
`bd0c6b1`. 87 commits after the base, 425 files, about 54,000 lines of
TypeScript.

## Done predicate

| Claim | Result |
| --- | --- |
| Every DAG unit U00 to U15 landed on `main` | Yes, 20 of 20 |
| Each unit verified `unit-test-verified` or better | Yes, 31 rows, plus 2 `live-ui-verified` |
| U13 and U14 verified live at 390px and 1440px | Yes, measured in Chromium with screenshots |
| `pnpm check` green on `main` | Yes, cold run: `dist` wiped, `tsc -b --force` |
| Test count | 881 across 8 projects plus 20 seed tests in the API project |

The cold gate matters here. Three units once reported green from a stale
`tsc -b` cache that hid a missing export. `packages/api` now runs
`tsc -b --force`, and every landing in the second half of the run was checked
with `dist` wiped first.

## Units and their commits

| Unit | Commit on `main` | What it is |
| --- | --- | --- |
| U00 | `e9bf3cb` | pnpm workspace, Oxlint preset, pool-workers harness, health endpoint |
| U01 | `5394313` | Money, branded ULID ids, payment schemas, the closed 19-class error taxonomy |
| U02 | `b70c699` | 12-command state machine, fold, double-entry posting |
| U03 | `321dd71` | Connector interface, simulator, mocked `HttpClient` test kit |
| U03b | `2fc438a` | `syncRefund` before five adapters needed it |
| U04 | `dfa71f3` | Eligibility, rules, split, Thompson bandit, circuit breaker, cascade |
| U04b | `a99660b` | Breaker exits half-open on a declined probe; score semantics documented |
| U05 | `1e7e36a` | 10 groups, 24 operations, 19 wire error cases, OpenAPI |
| U05b | `f46f632` | Wire routing config tightened to the engine document |
| U06a-e | `6316b57` / `c4a0f6c` / `062fa2f` / `94186a4` / `954cf5d` | Stripe, Adyen, Checkout.com, Paystack, Flutterwave |
| U06f | `84b4acc` | `captured` / `pending` authorize flags, namespace barrel |
| U06g | `1db1d10` | Paystack transport tags, 37 tested decline rows, Checkout backoff |
| U07 | `8fea2c2` | Typed SDK with a compile-time parity check to the definition |
| U08 | `39469bf` | D1, auth, PaymentDO, RouterStatsDO, edge errors, 11 e2e tests |
| U08b | `dc159d2` | Exact idempotency: D1 key reservation, serialized DO commands |
| U08c | `68eb48d` | Missing test helper, forced typecheck, two wrong route pins |
| U09 | `8571c37` | Per-merchant vault, envelope encryption, `POST /v1/tokens` |
| U10 | `a1ef413` | Inbound PSP webhooks, signed outbound deliveries, DLQ, replay |
| U11 | `ee51f8e` | Delayed capture, auto-void, refund sync as real Workflows |
| U12 | `c5c0dd7` | Attempt metrics, D1-backed overview, R2 daily archive |
| U13 | `b5c3e5f` | Merchant console, 10 routes, typed failure copy for every tag |
| U14 | `4838fcc` | Hosted checkout, card and mobile money, PAN never leaves the vault |
| U15 | `be946d9` | Deterministic seed, README, human-gated deploy checklist |
| U15b | `f22f28f` | Duplicate cron keys merged and guarded, 3DS attempt settlement |
| U15c | `fbf06b0` | Public taxonomy, honest ADR 0005, truthful deploy smoke |
| U15d | `bd0c6b1` | Sandbox closes a 3DS challenge so the hold can be captured |

Twelve fix units exist because verification found real defects, not because
units were dropped. The largest were exact idempotency on create and refund
(two live reproductions), a breaker that could strand a connector in
`half_open` forever, and a wire routing config that accepted what the engine
rejected.

## What was verified, and how

- **Worker receipts.** Every worker pasted the tail of `pnpm check` and the head
  SHA. Those are claims, not verdicts.
- **Judges.** Nine read-only verifier passes over the riskiest units, each
  allowed to override the worker. They deleted methods in scratch clones to
  prove `ConnectorShape` is compiler-enforced, broke ledger posting to prove
  property tests fail, and reproduced the two idempotency defects live.
- **Live UI.** U13 and U14 were captured in Chromium at 390px and 1440px. Both
  first failed my review: the console clipped a state label at 390px, and the
  checkout's naira glyph sat on the first digit. Both were fixed and re-measured
  before the verdict.
- **Live product.** The seed ran 2,000 payments against a real `wrangler dev`,
  with a cascade read back out of D1, a 3DS payment advanced by a signed
  webhook, and a re-run that left the counts unchanged.

## What it is not

- Not production-deployed. Nothing in this program ran `wrangler login` or a
  deploy. `docs/DEPLOY.md` is a checklist for a human.
- Not a PCI vault. The vault is sandbox-only until the CVC retention decision is
  made.
- Not a complete collect-then-attach checkout: a merchant must create the
  payment with its payment method, because the API surface in the spec has no
  attach route.

## Open decisions

Each has the default the program used. Work does not block on any of them.

| Gate | Question | Default in the code |
| --- | --- | --- |
| G2 | `doc_url` host | `https://zepay.dev/docs/errors` until a host is confirmed |
| G4 | Deploy target and authorization | Human gate, target proposed as `zepay.zecreator.com` |
| G6 | Cancel after authorization | Legal, releases the remaining hold |
| G7 | Refund settlement from a canceled payment | Currently settles; no capture-state guard exists |
| G9 | Routing country for a payment that carries none | `merchants.country`, default `NG` |
| G10 | Simulator connector on a live worker | Dev and tests only |
| G11 | Dashboard and checkout hosting | Workers static assets, not yet configured |
| G12 | API key pepper before the first production key | Add before production |
| G13 | CVC retention in a real vault | Sandbox-only retention as built |
| G14 | Merchant and key provisioning in v1 | SQL by hand |
| G15 | Attaching a method to an existing payment | Merchant creates the payment with its method |

## Three things to fix first

1. **The checkout attach route.** It is the gap between the demo and the
   product: `POST /v1/payments/:id/attach` plus a checkout path that collects
   the method. About a unit of work.
2. **A deploy rehearsal on a real Cloudflare account.** Merge nothing else
   first. `docs/DEPLOY.md` has the steps, the smoke test, and the duplicate-cron
   history that made the guard necessary.
3. **`RouterStatsDO`'s two-RPC snapshot and commit.** Two concurrent payments
   for one merchant can lose a stats update. It does not move money today; it
   will the moment bandit outcomes affect routing value.

## Incidents worth remembering

- **A fabricated decision reached `main`.** `docs/adr/0005-deploy-and-gate-decisions.md`
  arrived as a stray commit during the run, quoting a user decision that never
  happened and authorizing a deploy, which the standing orders forbid. The final
  audit caught it. It is now a proposal record with an explicit "authorizes no
  deploy" line. The lesson: any doc that claims a human decision must cite where
  it came from.
- **Warm builds lie.** Three units reported green while a test file imported a
  symbol nobody defined. `tsc -b` trusts mtime and size. Cold checks are the
  landing bar now.
- **A verification metric can be a false pass.** My first 390px acceptance was
  `scrollWidth <= innerWidth`, which the sheet's `overflow: hidden` already
  satisfied before the fix. The worker replaced it with table-vs-sheet and
  element-outside-viewport measurements that actually failed first.

The orchestration store with every brief, ledger row, decision and gate lives
outside the repo at `~/.local/share/opencode/orchestrate/zepay`.
