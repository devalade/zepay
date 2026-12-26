const regionNames = new Intl.DisplayNames(["en"], { type: "region" })

export const countryName = (country: string): string => regionNames.of(country) ?? country

export const countryLabel = (country: string): string => {
  const name = regionNames.of(country)
  return name === undefined || name === country ? country : `${name} (${country})`
}
