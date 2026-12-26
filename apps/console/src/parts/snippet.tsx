import { Code } from "./code.tsx"
import type { CodeProps } from "./code.tsx"
import { CopyIcon } from "./copy.tsx"

export interface SnippetProps extends CodeProps {
  readonly label: string
}

/** Something to paste in a terminal or a file. */
export const Snippet = ({ code, language, label }: SnippetProps) => (
  <div className="relative rounded-xl bg-muted">
    <pre className="mr-11 overflow-x-auto overscroll-x-contain py-3.5 pl-4 font-mono text-[12.5px] leading-relaxed" tabIndex={0} role="group" aria-label={label}>
      <Code code={code} language={language} />
    </pre>
    <span className="absolute top-2.5 right-2.5">
      <CopyIcon text={code} label={`Copy: ${label}`} />
    </span>
  </div>
)
