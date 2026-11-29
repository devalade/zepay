/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ZEPAY_BASE_URL?: string
  readonly VITE_ZEPAY_API_KEY?: string
  readonly VITE_ZEPAY_MOCK?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
