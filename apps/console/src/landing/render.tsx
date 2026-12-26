import { renderToStaticMarkup, renderToString } from "react-dom/server"
import { Landing } from "./Landing.tsx"
import { parts } from "./parts.tsx"

/** The landing page as HTML, with each living part drawn on its own so the browser can take it over. */
export const render = (): string =>
  Object.entries(parts).reduce(
    (page, [id, Part]) => page.replace(`>${id}</div>`, () => `>${renderToString(<Part />)}</div>`),
    renderToStaticMarkup(<Landing />)
  )
