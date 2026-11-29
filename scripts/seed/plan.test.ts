import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { buildPlan, currencyExponents, defaultPayments, seedCurrencies, seedScenarios, totalMinor } from "./plan.ts"
import type { PaymentPlan } from "./plan.ts"
import { formatMinor, summarize } from "./summary.ts"
import type { FollowupResult, Observation } from "./summary.ts"

const plan = buildPlan({ seed: "zepay", payments: defaultPayments })

const byScenario = (scenario: PaymentPlan["scenario"]): ReadonlyArray<PaymentPlan> =>
  plan.payments.filter((payment) => payment.scenario === scenario)

const lastFour = (payment: PaymentPlan): bigint => BigInt(payment.amount.amount) % 10_000n

await describe("seed plan", async () => {
  await it("is deterministic for one seed and different for another", () => {
    const again = buildPlan({ seed: "zepay", payments: defaultPayments })
    const other = buildPlan({ seed: "another-run", payments: defaultPayments })
    assert.deepEqual(again, plan)
    assert.notDeepEqual(other.payments.slice(0, 40), plan.payments.slice(0, 40))
  })

  await it("covers every currency and every scenario", () => {
    const currencies = new Set(plan.payments.map((payment) => payment.amount.currency))
    const scenarios = new Set(plan.payments.map((payment) => payment.scenario))
    assert.deepEqual([...currencies].toSorted(), [...seedCurrencies].toSorted())
    assert.deepEqual([...scenarios].toSorted(), [...seedScenarios].toSorted())
    for (const currency of seedCurrencies) {
      const count = plan.payments.filter((payment) => payment.amount.currency === currency).length
      assert.ok(count >= 20, `${currency} has ${count} payments`)
    }
  })

  await it("is balanced between approvals and failures", () => {
    const approvals = plan.payments.filter(
      (payment) => payment.expected._tag === "state" && payment.expected.state !== "requires_action"
    ).length
    const ratio = approvals / plan.payments.length
    assert.ok(ratio > 0.55 && ratio < 0.85, `approval ratio ${ratio}`)
  })

  await it("sets the simulator's magic digits only on the scenarios that need them", () => {
    for (const payment of byScenario("decline")) {
      assert.equal(lastFour(payment), 2n, `decline #${payment.index} amount ${payment.amount.amount}`)
    }
    for (const payment of byScenario("unavailable")) {
      assert.equal(lastFour(payment), 500n, `unavailable #${payment.index}`)
    }
    for (const payment of byScenario("timeout")) {
      assert.equal(lastFour(payment), 408n, `timeout #${payment.index}`)
    }
    for (const payment of plan.payments) {
      if (payment.scenario === "decline" || payment.scenario === "unavailable" || payment.scenario === "timeout") {
        continue
      }
      assert.ok(
        ![2n, 408n, 500n].includes(lastFour(payment)),
        `#${payment.index} (${payment.scenario}) accidentally hits a magic amount ${payment.amount.amount}`
      )
    }
  })

  await it("keeps every amount a positive integer in its currency's minor unit", () => {
    for (const payment of plan.payments) {
      assert.ok(BigInt(payment.amount.amount) > 0n, `#${payment.index} is not positive`)
      assert.ok(currencyExponents[payment.amount.currency] >= 0)
    }
  })

  await it("declares the expected outcome the simulator produces for each scenario", () => {
    for (const payment of plan.payments) {
      switch (payment.scenario) {
        case "approve":
          assert.deepEqual(payment.expected, { _tag: "state", state: "succeeded" })
          assert.equal(payment.captureMode, "automatic")
          break
        case "manual":
          assert.deepEqual(payment.expected, { _tag: "state", state: "requires_capture" })
          assert.equal(payment.captureMode, "manual")
          break
        case "three_ds":
          assert.deepEqual(payment.expected, { _tag: "state", state: "requires_action" })
          assert.equal(payment.method._tag, "card")
          if (payment.method._tag === "card") {
            assert.equal(payment.method.token, "three_ds")
          }
          break
        case "decline":
          assert.deepEqual(payment.expected, { _tag: "error", code: "payment_declined" })
          break
        case "unavailable":
        case "timeout":
          assert.deepEqual(payment.expected, { _tag: "error", code: "all_connectors_failed" })
          break
        default:
          assert.fail(`unhandled scenario ${payment.scenario}`)
      }
    }
  })

  await it("mixes payment methods", () => {
    const methods = new Set(plan.payments.map((payment) => payment.method._tag))
    assert.deepEqual([...methods].toSorted(), ["bank_transfer", "card", "mobile_money", "wallet_redirect"])
  })

  await it("places one outage window strictly inside the run", () => {
    assert.ok(plan.outage.start > 0)
    assert.ok(plan.outage.end > plan.outage.start)
    assert.ok(plan.outage.end <= plan.payments.length)
    assert.ok(plan.outage.end - plan.outage.start >= 36)
  })

  await it("adds up the plan's own totals", () => {
    const total = totalMinor(plan.payments)
    const summed = plan.payments.reduce((sum, payment) => sum + BigInt(payment.amount.amount), 0n)
    assert.equal(total, summed)
    const ngn = plan.payments
      .filter((payment) => payment.amount.currency === "NGN")
      .reduce((sum, payment) => sum + BigInt(payment.amount.amount), 0n)
    assert.ok(ngn > 0n)
  })
})

await describe("seed follow-ups", async () => {
  const captureSteps = plan.followups.filter((step) => step._tag === "capture")
  const refundSteps = plan.followups.filter((step) => step._tag === "refund")

  await it("advances every 3DS challenge through the inbound webhook", () => {
    const advances = plan.followups.filter((step) => step._tag === "advance")
    assert.equal(advances.length, byScenario("three_ds").length)
  })

  await it("captures partial and full manual holds, and voids some", () => {
    assert.ok(captureSteps.some((step) => step._tag === "capture" && step.sharePct < 100))
    assert.ok(captureSteps.some((step) => step._tag === "capture" && step.sharePct === 100))
    assert.ok(plan.followups.some((step) => step._tag === "cancel"))
  })

  await it("only captures manual holds and only refunds approvals", () => {
    const plans = new Map(plan.payments.map((payment) => [payment.index, payment]))
    for (const step of captureSteps) {
      assert.equal(plans.get(step.index)?.captureMode, "manual", `capture #${step.index}`)
    }
    for (const step of refundSteps) {
      assert.equal(plans.get(step.index)?.scenario, "approve", `refund #${step.index}`)
    }
  })

  await it("refunds part and all of a capture", () => {
    assert.ok(refundSteps.some((step) => step._tag === "refund" && step.sharePct === 100))
    assert.ok(refundSteps.some((step) => step._tag === "refund" && step.sharePct < 100))
  })
})

await describe("summary", async () => {
  const sample = plan.payments.slice(0, 3)
  const observations: ReadonlyArray<Observation> = sample.map((payment, index) => ({
    plan: payment,
    observed: index === 0
      ? { _tag: "state", state: "succeeded", accounts: ["ca_primary"] }
      : index === 1
        ? { _tag: "state", state: "requires_capture", accounts: ["ca_primary", "ca_secondary"] }
        : { _tag: "error", code: "payment_declined" }
  }))
  const followups: ReadonlyArray<FollowupResult> = [
    { step: { _tag: "capture", index: 1, sharePct: 60 }, ok: true, detail: "captured" },
    { step: { _tag: "refund", index: 0, sharePct: 100, reason: "test" }, ok: false, detail: "nope" }
  ]

  await it("counts states, currencies, accounts and error codes", () => {
    const summary = summarize(observations, followups)
    assert.equal(summary.payments, 3)
    assert.deepEqual(summary.states, [
      ["requires_capture", 1],
      ["succeeded", 1]
    ])
    assert.deepEqual(summary.errors, [["payment_declined", 1]])
    assert.deepEqual(summary.accounts, [
      ["ca_primary", 2],
      ["ca_secondary", 1]
    ])
    assert.equal(summary.attempts, 3)
    assert.equal(
      summary.currencies.reduce((sum, [, count]) => sum + count, 0),
      3
    )
  })

  await it("sums authorized volume per currency and adds up", () => {
    const summary = summarize(observations, followups)
    let expected = 0n
    for (const observation of observations) {
      const state = observation.observed
      if (state._tag === "state" && (state.state === "succeeded" || state.state === "requires_capture")) {
        expected += BigInt(observation.plan.amount.amount)
      }
    }
    const total = summary.volume.reduce((sum, entry) => sum + entry.amount, 0n)
    assert.equal(total, expected)
  })

  await it("reports a mismatch when the wire disagrees with the plan", () => {
    const first = sample[0] ?? plan.payments[0]
    assert.ok(first !== undefined)
    const wrong: Observation = {
      plan: first,
      observed: { _tag: "error", code: "connector_timeout" }
    }
    const summary = summarize([wrong], [])
    assert.equal(summary.mismatches.length, 1)
    assert.match(summary.mismatches[0] ?? "", /expected/)
  })

  await it("treats a breaker refusal as a refusal, not a disagreement", () => {
    const first = sample[0] ?? plan.payments[0]
    assert.ok(first !== undefined)
    const refused: Observation = {
      plan: first,
      observed: { _tag: "error", code: "no_eligible_connector" }
    }
    const summary = summarize([refused], [])
    assert.equal(summary.refused, 1)
    assert.equal(summary.mismatches.length, 0)
    assert.deepEqual(summary.errors, [["no_eligible_connector", 1]])
  })

  await it("treats a decline that only saw availability failures as a refusal", () => {
    const declined = plan.payments.find((payment) => payment.expected._tag === "error" &&
      payment.expected.code === "payment_declined")
    assert.ok(declined !== undefined)
    const summary = summarize(
      [{ plan: declined, observed: { _tag: "error", code: "all_connectors_failed" } }],
      []
    )
    assert.equal(summary.refused, 1)
    assert.equal(summary.mismatches.length, 0)
  })

  await it("counts follow-up failures", () => {
    const summary = summarize(observations, followups)
    assert.equal(summary.followups.captured, 1)
    assert.equal(summary.followups.refunded, 1)
    assert.equal(summary.followups.failed, 1)
  })

  await it("formats minor units per currency exponent", () => {
    assert.equal(formatMinor(125_000n, "NGN"), "1250.00")
    assert.equal(formatMinor(125_000n, "XOF"), "125000")
    assert.equal(formatMinor(5n, "USD"), "0.05")
  })
})
