import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { renderErrorsMarkdown } from "../src/errors/docs.ts"

writeFileSync(join(import.meta.dirname, "../../../docs/errors.md"), renderErrorsMarkdown())
