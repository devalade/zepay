const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u

/** What is wrong with an email, if anything. A subscription needs one, a single payment does not. */
export const emailProblem = (typed: string, needed: boolean): string | undefined => {
  const email = typed.trim()
  if (email === "") {
    return needed ? "Enter your email. Your renewals are sent there." : undefined
  }
  return emailPattern.test(email) ? undefined : "Enter an email like you@example.com."
}
