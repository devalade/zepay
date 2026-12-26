import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { Landing, rehearsalId } from "./Landing.tsx"
import { Rehearsal } from "./Rehearsal.tsx"

/** The landing page as HTML, with its living part drawn on its own so the browser can take it over. */
export const render = (): string => renderToStaticMarkup(<Landing />).replace(`>${rehearsalId}</div>`, () => `>${renderToString(<Rehearsal />)}</div>`)
