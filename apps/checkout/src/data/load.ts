import type { ZepayFailure } from "@zepay/sdk/effect"
import { Result } from "effect"
import { useEffect, useState } from "react"
import type { Answer } from "./gateway.ts"

export interface Loaded<A> {
  /** What was read last. It stays while something else is read. */
  readonly data?: A
  readonly failure?: ZepayFailure
  readonly loading: boolean
}

/** Reads once, and again each time `call` changes. Keep `call` stable with `useCallback`. */
export const useLoad = <A>(call: () => Answer<A>) => {
  const [answered, setAnswered] = useState<{ readonly call: () => Answer<A>; readonly failure?: ZepayFailure }>()
  const [data, setData] = useState<A>()
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let left = false
    void call().then((result) => {
      if (left) {
        return
      }
      if (Result.isSuccess(result)) {
        setData(() => result.success)
        setAnswered({ call })
      } else {
        setAnswered({ call, failure: result.failure })
      }
    })
    return () => {
      left = true
    }
  }, [call, again])
  const loaded: Loaded<A> = {
    ...(data === undefined ? undefined : { data }),
    ...(answered?.failure === undefined ? undefined : { failure: answered.failure }),
    loading: answered?.call !== call
  }
  return {
    ...loaded,
    setData: (next: A) => setData(() => next),
    reload: () => {
      setAnswered(undefined)
      setAgain((count) => count + 1)
    }
  }
}
