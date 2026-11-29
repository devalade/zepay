/// <reference types="vite/client" />

// The hosted checkout may only be built with a publishable key. A secret key
// never reaches this bundle: `scripts/build-site.mjs` fails the build on one,
// and `api/live.ts` refuses any key that is not publishable.
interface ImportMetaEnv {
  readonly VITE_ZEPAY_BASE_URL?: string
  readonly VITE_ZEPAY_PUBLISHABLE_KEY?: string
  readonly VITE_CHECKOUT_FIXTURE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
