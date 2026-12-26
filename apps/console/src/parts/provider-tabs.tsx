import { Link, useMatchRoute } from "@tanstack/react-router"
import { LinkTabs, linkTab } from "./link-tabs.tsx"

export const ProviderTabs = () => {
  const routing = useMatchRoute()({ to: "/providers/routing", fuzzy: true }) !== false
  return (
    <LinkTabs label="Providers">
      <Link to="/providers" activeOptions={{ exact: true, includeSearch: false }} aria-current={routing ? undefined : "page"} className={linkTab}>
        Accounts
      </Link>
      <Link to="/providers/routing" activeOptions={{ includeSearch: false }} className={linkTab}>
        Routing
      </Link>
    </LinkTabs>
  )
}
