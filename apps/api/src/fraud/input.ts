import type { FraudCheckInput, PaymentIntent } from "@zepay/domain"

const metadataValue = (
  metadata: Readonly<Record<string, string>>,
  key: string
): string | undefined => {
  const value = metadata[key]?.trim()
  return value === undefined || value === "" ? undefined : value
}

/**
 * The facts the built-in rules may use. Card and phone come from the method;
 * the shopper's email, address and country come from the payment's metadata,
 * because that is where the merchant and the payment page already put them.
 */
export const fraudInputOf = (payment: PaymentIntent): FraudCheckInput => {
  const method = payment.paymentMethod
  const metadata = payment.metadata
  const cardToken = method?._tag === "card" ? method.token : undefined
  const phoneNumber = method?._tag === "mobile_money" ? method.phoneNumber : undefined
  const email = metadataValue(metadata, "email") ?? metadataValue(metadata, "subscriber_email")
  const ip = metadataValue(metadata, "shopper_ip")
  const shopperCountry = metadataValue(metadata, "shopper_country")
  const cardCountry = metadataValue(metadata, "card_country")
  const phoneCountry = metadataValue(metadata, "phone_country")
  return {
    amount: payment.amount,
    ...(cardToken === undefined ? undefined : { cardToken }),
    ...(phoneNumber === undefined ? undefined : { phoneNumber }),
    ...(email === undefined ? undefined : { email }),
    ...(ip === undefined ? undefined : { ip }),
    ...(shopperCountry === undefined ? undefined : { shopperCountry }),
    ...(cardCountry === undefined ? undefined : { cardCountry }),
    ...(phoneCountry === undefined ? undefined : { phoneCountry })
  }
}
