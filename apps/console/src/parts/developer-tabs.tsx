import { Link, useLocation } from "@tanstack/react-router"
import { LinkTabs, linkTab } from "./link-tabs.tsx"

export const DeveloperTabs = () => {
  const inside = useLocation({ select: (location) => location.pathname.startsWith("/developers/webhooks") || location.pathname.startsWith("/developers/errors") })
  return (
    <LinkTabs label="Developers">
      <Link to="/developers" activeOptions={{ exact: true, includeSearch: false }} aria-current={inside ? undefined : "page"} className={linkTab}>
        Keys
      </Link>
      <Link to="/developers/webhooks" activeOptions={{ includeSearch: false }} className={linkTab}>
        Webhooks
      </Link>
      <Link to="/developers/errors" activeOptions={{ includeSearch: false }} className={linkTab}>
        Errors
      </Link>
    </LinkTabs>
  )
}
