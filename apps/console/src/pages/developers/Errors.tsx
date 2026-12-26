import { useLocation } from "@tanstack/react-router"
import { Headline } from "@zepay/kit/parts/headline"
import { DeveloperTabs } from "#parts/developer-tabs.tsx"
import { ErrorList } from "./ErrorList.tsx"

export const Errors = () => (
  <div data-scroll-restoration-id="errors" className="h-full overflow-y-auto overscroll-contain pb-10">
    <DeveloperTabs />
    <Headline lead="Every error has a code." rest="Find yours and what to do about it." />
    <ErrorList asked={useLocation({ select: (location) => location.hash })} />
  </div>
)
