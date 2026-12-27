/** Anyone can call a public address, so one server takes only so many a minute. */
export const roomFor = (most: number) => {
  let minute = 0
  let taken = 0
  return (now: number): boolean => {
    const current = Math.floor(now / 60_000)
    if (current !== minute) {
      minute = current
      taken = 0
    }
    taken += 1
    return taken <= most
  }
}
