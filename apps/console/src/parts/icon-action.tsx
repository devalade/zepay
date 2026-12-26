import { Icon } from "@zepay/kit/parts/icon"
import type { IconShape } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { Spinner } from "@zepay/kit/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@zepay/kit/ui/tooltip"

export interface IconActionProps {
  readonly label: string
  readonly icon: IconShape
  readonly busy?: boolean
  readonly press: () => void
}

/** A small action beside a fact. Its name shows on hover and is read aloud. */
export const IconAction = ({ label, icon, busy = false, press }: IconActionProps) => (
  <Tooltip>
    <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} disabled={busy} onClick={press} />}>{busy ? <Spinner /> : <Icon icon={icon} />}</TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
)
