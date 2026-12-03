/// <reference types="vite/client" />

declare module "@phosphor-icons/web/regular"

// The hosted checkout holds only a session id, which names one payment. A
// secret key never reaches this bundle: `scripts/build-site.mjs` fails the
// build on one.
interface ImportMetaEnv {
  readonly VITE_ZEPAY_BASE_URL?: string
  readonly VITE_CHECKOUT_FIXTURE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
