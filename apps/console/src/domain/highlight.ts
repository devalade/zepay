export type CodeLanguage = "javascript" | "shell"

const kinds = ["comment", "key", "string", "keyword", "option", "name"] as const

export type CodeKind = (typeof kinds)[number]

export interface CodePart {
  readonly text: string
  /** Where it starts in the code. */
  readonly start: number
  /** Absent for the text in between. */
  readonly kind?: CodeKind
}

/** One named group per kind; the first that matches wins. */
const grammars: Record<CodeLanguage, RegExp> = {
  javascript:
    /(?<comment>\/\/.*)|(?<key>"[^"\n]*"(?=:)|\b\w+(?=:))|(?<string>"[^"\n]*")|(?<keyword>\b(?:async|await|const|export|from|if|import|new|type|typeof)\b)|(?<name>\b[A-Z]\w*|\b\w+(?=\())/gu,
  shell: /(?<comment>^#.*)|(?<key>"[^"\n]*"(?=:))|(?<string>"[^"\n]*")|(?<keyword>^(?:curl|export|npm install|npx)\b)|(?<option>(?<=\s)-\w+)|(?<name>\b[A-Z_]+(?==))/gmu
}

/** Splits code into parts to colour. Joined again, they are the code, unchanged. */
export const highlight = (code: string, language: CodeLanguage): ReadonlyArray<CodePart> => {
  const parts: Array<CodePart> = []
  let end = 0
  for (const match of code.matchAll(grammars[language])) {
    const [text] = match
    const kind = kinds.find((each) => match.groups?.[each] !== undefined)
    if (match.index > end) {
      parts.push({ text: code.slice(end, match.index), start: end })
    }
    parts.push({ text, start: match.index, ...(kind === undefined ? undefined : { kind }) })
    end = match.index + text.length
  }
  return end < code.length ? [...parts, { text: code.slice(end), start: end }] : parts
}
