import { highlight } from "#domain/highlight.ts"
import type { CodeKind, CodeLanguage } from "#domain/highlight.ts"
import { CopyIcon } from "./copy.tsx"

const colours: Record<CodeKind, string> = {
  comment: "text-small",
  key: "text-foreground",
  string: "text-success-foreground",
  keyword: "text-primary",
  option: "text-warning-foreground",
  name: "text-warning-foreground"
}

export interface SnippetProps {
  readonly code: string
  readonly language: CodeLanguage
  readonly label: string
}

/** Something to paste in a terminal or a file. */
export const Snippet = ({ code, language, label }: SnippetProps) => (
  <div className="relative rounded-xl bg-muted">
    <pre className="mr-11 overflow-x-auto overscroll-x-contain py-3.5 pl-4 font-mono text-[12.5px] leading-relaxed" tabIndex={0} role="group" aria-label={label}>
      <code>
        {highlight(code, language).map(({ text, kind, start }) => (
          <span key={start} className={kind === undefined ? "text-muted-foreground" : colours[kind]}>
            {text}
          </span>
        ))}
      </code>
    </pre>
    <span className="absolute top-2.5 right-2.5">
      <CopyIcon text={code} label={`Copy: ${label}`} />
    </span>
  </div>
)
