const emailShape = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u

export const normalizeEmail = (value: string): string => value.trim()

export const emailProblem = (value: string): string | undefined => {
  const email = normalizeEmail(value)
  if (email === "") {
    return "Enter your email."
  }
  if (!emailShape.test(email)) {
    return "Enter an email address like you@company.com."
  }
  return undefined
}
