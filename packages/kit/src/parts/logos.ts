import adyen from "../brands/adyen.svg?url"
import airtel from "../brands/airtel.svg?url"
import celtiis from "../brands/celtiis.svg?url"
import checkout from "../brands/checkout.png?url"
import fedapay from "../brands/fedapay.svg?url"
import feexpay from "../brands/feexpay.png?url"
import flutterwave from "../brands/flutterwave.png?url"
import kkiapay from "../brands/kkiapay.png?url"
import moov from "../brands/moov.png?url"
import mpesa from "../brands/mpesa.png?url"
import mtn from "../brands/mtn.svg?url"
import orange from "../brands/orange.png?url"
import pawapay from "../brands/pawapay.png?url"
import payplus from "../brands/payplus.png?url"
import paystack from "../brands/paystack.png?url"
import stripe from "../brands/stripe.svg?url"
import wave from "../brands/wave.png?url"

// Official files only. Each one's source is in ../brands/SOURCES.md.
const images = new Map<string, string>([
  ["stripe", stripe],
  ["adyen", adyen],
  ["checkout", checkout],
  ["paystack", paystack],
  ["flutterwave", flutterwave],
  ["pawapay", pawapay],
  ["fedapay", fedapay],
  ["feexpay", feexpay],
  ["payplus", payplus],
  ["kkiapay", kkiapay],
  ["mtn", mtn],
  ["orange", orange],
  ["mpesa", mpesa],
  ["moov", moov],
  ["wave", wave],
  ["celtiis", celtiis],
  ["airtel", airtel]
])

export const logoOf = (brand: string): string | undefined => images.get(brand)
