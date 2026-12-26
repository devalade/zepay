import type { Provider, ProviderField } from "../providers.ts"

const nameShape = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

export const isName = (name: string): boolean => name.length <= 40 && nameShape.test(name)

/** `Robe en pagne, taille M` becomes `robe-en-pagne-taille-m`. */
export const nameFrom = (text: string): string =>
  text
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .slice(0, 36)
    .replaceAll(/^-+|-+$/gu, "")

/** The first of `name`, `name-2`, `name-3` that nothing else has. */
export const freeName = (name: string, taken: ReadonlySet<string>): string => {
  const start = name === "" ? "product" : name
  let free = start
  for (let count = 2; taken.has(free); count += 1) {
    free = `${start}-${count}`
  }
  return free
}

/** `FEDAPAY_SECRET_KEY`. */
export const variableOf = (provider: Provider, field: ProviderField): string =>
  `${provider.kind}_${field.name.replaceAll(/[A-Z]/gu, (letter) => `_${letter}`)}`.toUpperCase()
