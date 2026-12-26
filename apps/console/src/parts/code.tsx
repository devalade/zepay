import { highlight } from "#domain/highlight.ts"
import type { CodeKind, CodeLanguage } from "#domain/highlight.ts"

const colours: Record<CodeKind, string> = {
  comment: "text-small",
  key: "text-foreground",
  string: "text-success-foreground",
  keyword: "text-primary",
  option: "text-warning-foreground",
  name: "text-warning-foreground"
}

export interface CodeProps {
  readonly code: string
  readonly language: CodeLanguage
}

/** Code to read, with its colours. */
export const Code = ({ code, language }: CodeProps) => (
  <code>
    {highlight(code, language).map(({ text, kind, start }) => (
      <span key={start} className={kind === undefined ? "text-muted-foreground" : colours[kind]}>
        {text}
      </span>
    ))}
  </code>
)
