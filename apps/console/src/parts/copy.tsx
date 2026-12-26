import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { toast } from "@zepay/kit/ui/sonner"
import { useEffect, useState } from "react"
import type { ComponentProps } from "react"

const useCopy = (text: string) => {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) {
      return undefined
    }
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = () => {
    void navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => toast.error("Copy did not work. Select the text instead.")
    )
  }
  return { copied, copy }
}

/** A small copy button beside a value that is already on screen. */
export const CopyIcon = ({ text, label }: { readonly text: string; readonly label: string }) => {
  const { copied, copy } = useCopy(text)
  return (
    <Button variant="ghost" size="icon-xs" aria-label={copied ? "Copied" : label} onClick={copy}>
      <Icon icon={copied ? Tick02Icon : Copy01Icon} />
    </Button>
  )
}

export interface CopyButtonProps extends Pick<ComponentProps<typeof Button>, "className" | "size" | "variant"> {
  readonly text: string
  readonly children: string
}

export const CopyButton = ({ text, children, ...props }: CopyButtonProps) => {
  const { copied, copy } = useCopy(text)
  return (
    <Button {...props} onClick={copy}>
      <Icon icon={copied ? Tick02Icon : Copy01Icon} />
      {copied ? "Copied" : children}
    </Button>
  )
}
