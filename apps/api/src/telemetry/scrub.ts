const email = /[^\s@"'<>()]+@[^\s@"'<>()]+\.[^\s@"'<>()]+/gu
const quoted = /"[^"\n]*"|'[^'\n]*'|`[^`\n]*`/gu
const credential = /\b(?:sk|pk|tok|whsec|Bearer)[_ ][\w.~+/=-]+/gu
const longDigits = /\+?\d(?:[\s().-]?\d){5,}/gu
const longToken = /\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{32,}\b/gu

/**
 * An error's words may repeat what someone typed. Emails, phone and card
 * numbers, keys and anything in quotes never leave Zepay.
 */
export const scrub = (text: string): string =>
  text
    .replaceAll(quoted, "[hidden]")
    .replaceAll(email, "[hidden]")
    .replaceAll(credential, "[hidden]")
    .replaceAll(longDigits, "[hidden]")
    .replaceAll(longToken, "[hidden]")

const stackLine = /^\s*(?:at\s|\S*@\S+:\d+)/u
const pageToken = /\/[sp]\/[^\s/:)]+/gu
const query = /\?[^\s):]*/gu

/** Only where the code was: the lines before the first frame repeat the message. */
export const framesOf = (stack: string): string =>
  stack
    .split("\n")
    .filter((line) => stackLine.test(line))
    .slice(0, 30)
    .map((line) => line.trim().replaceAll(query, "").replaceAll(pageToken, "/[hidden]").slice(0, 300))
    .join("\n")
