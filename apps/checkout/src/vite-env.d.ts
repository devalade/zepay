/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ZEPAY_BASE_URL?: string
  readonly VITE_ZEPAY_MERCHANT_KEY?: string
  readonly VITE_ZEPAY_PUBLISHABLE_KEY?: string
  readonly VITE_CHECKOUT_FIXTURE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
