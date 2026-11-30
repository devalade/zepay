import { Schema } from "effect"

/**
 * ISO 3166-1 alpha-2 country code. Kept as a local brand because the domain
 * package models money, ids and payments, not addresses.
 */
export const CountryCode = Schema.String.pipe(Schema.brand("CountryCode"))

export type CountryCode = typeof CountryCode.Type

export const countryCode = (value: string): CountryCode => Schema.decodeSync(CountryCode)(value)

/**
 * The identifier a PSP assigns to an object it holds (a payment, a refund).
 * Opaque and only meaningful to the connector that produced it.
 */
export const ConnectorReference = Schema.String.pipe(Schema.brand("ConnectorReference"))

export type ConnectorReference = typeof ConnectorReference.Type

export const connectorReference = (value: string): ConnectorReference => Schema.decodeSync(ConnectorReference)(value)
