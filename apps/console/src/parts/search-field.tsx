import { Search01Icon } from "@hugeicons/core-free-icons"
import { Icon } from "@zepay/kit/parts/icon"
import { Input } from "@zepay/kit/ui/input"
import { cn } from "cn"
import { useEffect, useState } from "react"

export interface SearchFieldProps {
  readonly label: string
  readonly placeholder: string
  readonly value: string | undefined
  readonly change: (words: string | undefined) => void
  readonly className?: string
}

/** Typing stays instant; the list follows once the words settle. */
export const SearchField = ({ label, placeholder, value = "", change, className }: SearchFieldProps) => {
  const [typed, setTyped] = useState(value)
  const [last, setLast] = useState(value)
  if (value !== last) {
    setLast(value)
    setTyped(value)
  }
  useEffect(() => {
    const words = typed.trim()
    if (words === value.trim()) {
      return undefined
    }
    const timer = setTimeout(() => change(words === "" ? undefined : words), 200)
    return () => clearTimeout(timer)
  }, [typed, value, change])
  return (
    <div className={cn("relative min-w-0", className)}>
      <Icon icon={Search01Icon} className="pointer-events-none absolute top-2.5 left-2.5 text-faint" />
      <Input type="search" aria-label={label} placeholder={placeholder} value={typed} onChange={(event) => setTyped(event.target.value)} className="pl-8" />
    </div>
  )
}
