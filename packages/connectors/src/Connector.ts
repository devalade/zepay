import { Context } from "effect"
import type { Effect, Option } from "effect"
import type { HttpClient } from "effect/http"
import type { ConnectorError } from "@zepay/domain"
import type {
  AuthorizeRequest,
  AuthorizeResult,
  CaptureRequest,
  CaptureResult,
  ConnectorCapabilities,
  ListTransactionsRequest,
  PayoutRequest,
  PayoutResult,
  PayoutSyncRequest,
  PayoutSyncResult,
  ProviderTransaction,
  RefundRequest,
  RefundResult,
  RefundSyncStatus,
  SyncRefundRequest,
  SyncRequest,
  SyncResult,
  VoidRequest,
  VoidResult,
  WebhookEvent,
  WebhookRequest
} from "./protocol.ts"

/**
 * One PSP behind one credential set. Every method fails only with
 * `ConnectorError`, and every method may reach the network through
 * `HttpClient`, so callers provide the transport once for the whole program.
 *
 * `capabilities` is static data, not an effect: routing reads it without
 * running anything.
 */
export interface ConnectorShape {
  /**
   * One authenticated read at the provider that moves no money, to learn that
   * the keys are accepted. `Option.none()` says the provider documents no such
   * read, so the keys cannot be checked.
   */
  readonly checkKeys: Option.Option<Effect.Effect<void, ConnectorError, HttpClient.HttpClient>>
  readonly capabilities: ConnectorCapabilities
  readonly authorize: (
    request: AuthorizeRequest
  ) => Effect.Effect<AuthorizeResult, ConnectorError, HttpClient.HttpClient>
  readonly capture: (
    request: CaptureRequest
  ) => Effect.Effect<CaptureResult, ConnectorError, HttpClient.HttpClient>
  readonly void: (request: VoidRequest) => Effect.Effect<VoidResult, ConnectorError, HttpClient.HttpClient>
  readonly refund: (request: RefundRequest) => Effect.Effect<RefundResult, ConnectorError, HttpClient.HttpClient>
  readonly sync: (request: SyncRequest) => Effect.Effect<SyncResult, ConnectorError, HttpClient.HttpClient>
  readonly syncRefund: (
    request: SyncRefundRequest
  ) => Effect.Effect<RefundSyncStatus, ConnectorError, HttpClient.HttpClient>
  /**
   * The provider's own history for a day range, for providers that publish one.
   * Reconciliation uses it to find records Zepay never saw; a provider without
   * it is reconciled through `sync` and `syncRefund` alone.
   */
  readonly listTransactions?: (
    request: ListTransactionsRequest
  ) => Effect.Effect<ReadonlyArray<ProviderTransaction>, ConnectorError, HttpClient.HttpClient>
  /**
   * Sends money out. `rejected` means the provider refused before accepting, so
   * another account may try; after `accepted` the payout is never sent twice.
   */
  readonly payout?: (
    request: PayoutRequest
  ) => Effect.Effect<PayoutResult, ConnectorError, HttpClient.HttpClient>
  readonly syncPayout?: (
    request: PayoutSyncRequest
  ) => Effect.Effect<PayoutSyncResult, ConnectorError, HttpClient.HttpClient>
  readonly verifyWebhook: (
    request: WebhookRequest
  ) => Effect.Effect<void, ConnectorError, HttpClient.HttpClient>
  readonly parseWebhook: (
    request: WebhookRequest
  ) => Effect.Effect<WebhookEvent, ConnectorError, HttpClient.HttpClient>
}

export class Connector extends Context.Service<Connector, ConnectorShape>()("@zepay/connectors/Connector") {}
