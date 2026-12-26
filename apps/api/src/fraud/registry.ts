import { makeSimulatorFraudProvider } from "@zepay/connectors"
import type { FraudProviderShape } from "@zepay/connectors"
import type { ApiKeyMode } from "@zepay/api-spec"

/**
 * The one place a fraud provider is chosen. Only the simulator exists today:
 * `docs/providers.md` names no outside fraud service, and an adapter may not
 * invent an endpoint. It is for tests, so a live payment has none: an email a
 * shopper types must never decide a real payment.
 */
const simulator = makeSimulatorFraudProvider()

export const fraudProviderOf = (mode: ApiKeyMode): FraudProviderShape | undefined =>
  mode === "test" ? simulator : undefined
