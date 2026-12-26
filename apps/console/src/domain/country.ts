const regionNames = new Intl.DisplayNames(["en"], { type: "region" })

export const countryLabel = (country: string): string => {
  const name = regionNames.of(country)
  return name === undefined || name === country ? country : `${name} (${country})`
}
