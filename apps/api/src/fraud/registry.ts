import { makeSimulatorFraudProvider } from "@zepay/connectors"
import type { FraudProviderShape } from "@zepay/connectors"

/**
 * The one place a fraud provider is chosen. Only the simulator exists today:
 * `docs/providers.md` names no outside fraud service, and an adapter may not
 * invent an endpoint.
 */
export const fraudProviderOf = (): FraudProviderShape => makeSimulatorFraudProvider()
