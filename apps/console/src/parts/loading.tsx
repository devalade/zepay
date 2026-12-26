import { useEffect, useRef } from "react"
import { Skeleton } from "@zepay/kit/ui/skeleton"
import { Spinner } from "@zepay/kit/ui/spinner"

const rows = [72, 54, 63, 48]

/** Placeholder rows. They wait a moment first, so a quick answer never flashes them. */
export const LoadingRows = () => (
  <div role="status" aria-label="Loading" className="fill-mode-backwards delay-300 duration-300 animate-in fade-in">
    {rows.map((width) => (
      <div key={width} className="flex h-[60px] items-center gap-6 border-t px-5 md:px-8">
        <Skeleton className="h-3.5" style={{ width: `${width / 2}%` }} />
        <Skeleton className="ml-auto h-3.5 w-20" />
      </div>
    ))}
  </div>
)

export interface MoreProps {
  readonly hasMore: boolean
  readonly loading: boolean
  readonly load: () => void
}

/** Loads the next page when the end of the list comes into view. */
export const More = ({ hasMore, loading, load }: MoreProps) => {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const target = end.current
    if (target === null || !hasMore || loading) {
      return undefined
    }
    const watcher = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          load()
        }
      },
      { rootMargin: "400px" }
    )
    watcher.observe(target)
    return () => watcher.disconnect()
  }, [hasMore, loading, load])
  return hasMore ? (
    <div ref={end} className="grid h-14 place-items-center text-small">
      {loading ? <Spinner /> : null}
    </div>
  ) : null
}
