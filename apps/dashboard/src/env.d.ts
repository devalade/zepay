/// <reference types="vite/client" />

declare module "@phosphor-icons/web/regular"

// Nothing secret is built into this bundle. The console asks the operator for a
// secret key and keeps it in session storage, so only the optional API host and
// the explicit demo flag are read at build time.
interface ImportMetaEnv {
  readonly VITE_ZEPAY_BASE_URL?: string
  readonly VITE_ZEPAY_MOCK?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
