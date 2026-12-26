import { Link, useMatchRoute } from "@tanstack/react-router"
import { LinkTabs, linkTab } from "./link-tabs.tsx"

export const PayoutTabs = () => {
  const comparing = useMatchRoute()({ to: "/payouts/reconciliation", fuzzy: true }) !== false
  return (
    <LinkTabs label="Payouts">
      <Link to="/payouts" activeOptions={{ exact: true, includeSearch: false }} aria-current={comparing ? undefined : "page"} className={linkTab}>
        Money sent
      </Link>
      <Link to="/payouts/reconciliation" activeOptions={{ includeSearch: false }} className={linkTab}>
        Reconciliation
      </Link>
    </LinkTabs>
  )
}
