import { CopyIcon } from "./copy.tsx"

/** Something to paste in a terminal or a file. */
export const Snippet = ({ code, label }: { readonly code: string; readonly label: string }) => (
  <div className="relative rounded-xl bg-muted">
    <pre className="overflow-x-auto overscroll-x-contain px-4 py-3.5 pr-12 font-mono text-[12.5px] leading-relaxed" tabIndex={0} role="group" aria-label={label}>
      <code>{code}</code>
    </pre>
    <span className="absolute top-2.5 right-2.5 rounded-md bg-muted">
      <CopyIcon text={code} label={`Copy: ${label}`} />
    </span>
  </div>
)
