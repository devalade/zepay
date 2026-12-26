import type { PaymentCountsQuery, PaymentListQuery, PaymentMethodFilter, PaymentStatusGroup } from "@zepay/api-spec"
import type { ConnectorAccountId, CurrencyCode } from "@zepay/domain"
import { DateTime } from "effect"

export interface PaymentsSearch {
  readonly group?: PaymentStatusGroup | undefined
  readonly q?: string | undefined
  readonly method?: PaymentMethodFilter | undefined
  readonly currency?: CurrencyCode | undefined
  readonly account?: ConnectorAccountId | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
}

const startOf = (day: string): Date => new Date(`${day}T00:00:00`)
const endOf = (day: string): Date => new Date(`${day}T23:59:59.999`)

/** The filters both the list and the tab counts obey. Days are the merchant's own. */
export const countsQueryOf = ({ method, currency, account, from, to }: PaymentsSearch): PaymentCountsQuery => ({
  ...(method === undefined ? undefined : { method }),
  ...(currency === undefined ? undefined : { currency }),
  ...(account === undefined ? undefined : { connectorAccountId: account }),
  ...(from === undefined ? undefined : { createdAfter: DateTime.fromDateUnsafe(startOf(from)) }),
  ...(to === undefined ? undefined : { createdBefore: DateTime.fromDateUnsafe(endOf(to)) })
})

export const listQueryOf = (search: PaymentsSearch): PaymentListQuery => ({
  ...countsQueryOf(search),
  ...(search.group === undefined ? undefined : { group: search.group }),
  ...(search.q === undefined ? undefined : { q: search.q.trim() }),
  limit: 40
})
