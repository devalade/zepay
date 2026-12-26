import { countryOfPhone } from "@zepay/core"
import type { FraudCheckInput, PaymentIntent } from "@zepay/domain"

const metadataValue = (
  metadata: Readonly<Record<string, string>>,
  key: string
): string | undefined => {
  const value = metadata[key]?.trim()
  return value === undefined || value === "" ? undefined : value
}

export interface Shopper {
  readonly address?: string
  readonly country?: string
}

/**
 * Where the shopper is: seen by the payment page, or written in the metadata by
 * a merchant who confirms from their own server. Undefined when no shopper is
 * there, as for a renewal.
 */
export const shopperOf = (payment: PaymentIntent, seen: Shopper | undefined): Shopper | undefined => {
  const address = metadataValue(payment.metadata, "shopper_ip") ?? seen?.address
  const country = metadataValue(payment.metadata, "shopper_country") ?? seen?.country
  return seen === undefined && address === undefined && country === undefined
    ? undefined
    : {
        ...(address === undefined ? undefined : { address }),
        ...(country === undefined ? undefined : { country })
      }
}

/**
 * The facts the built-in rules may use. Card and phone come from the method,
 * the email from the payment's metadata.
 */
export const fraudInputOf = (payment: PaymentIntent, shopper: Shopper | undefined): FraudCheckInput => {
  const method = payment.paymentMethod
  const metadata = payment.metadata
  const cardToken = method?._tag === "card" ? method.token : undefined
  const phoneNumber = method?._tag === "mobile_money" ? method.phoneNumber : undefined
  const email = metadataValue(metadata, "email") ?? metadataValue(metadata, "subscriber_email")
  const cardCountry = metadataValue(metadata, "card_country")
  const phoneCountry =
    (phoneNumber === undefined ? undefined : countryOfPhone(phoneNumber)) ?? metadataValue(metadata, "phone_country")
  return {
    amount: payment.amount,
    ...(cardToken === undefined ? undefined : { cardToken }),
    ...(phoneNumber === undefined ? undefined : { phoneNumber }),
    ...(email === undefined ? undefined : { email }),
    ...(shopper?.address === undefined ? undefined : { ip: shopper.address }),
    ...(shopper?.country === undefined ? undefined : { shopperCountry: shopper.country }),
    ...(cardCountry === undefined ? undefined : { cardCountry }),
    ...(phoneCountry === undefined ? undefined : { phoneCountry })
  }
}
