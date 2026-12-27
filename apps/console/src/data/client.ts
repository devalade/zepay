import { keepPreviousData, QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouteContext } from "@tanstack/react-router"
import type { MerchantProfile } from "@zepay/api-spec"
import { RequestFailed } from "@zepay/sdk/effect"
import type { ZepayClient, ZepayFailure } from "@zepay/sdk/effect"
import { Effect } from "effect"
import { useContext } from "react"
import { CodeCheck, needsCode } from "./code-check.ts"
import type { Session } from "./session.ts"

declare module "@tanstack/react-query" {
  interface Register {
    defaultError: ZepayFailure
  }
}

/** Runs one call. It rejects with a typed failure and nothing else. */
export const run = <A>(call: Effect.Effect<A, ZepayFailure>, signal?: AbortSignal): Promise<A> =>
  Effect.runPromise(
    call.pipe(
      Effect.catchDefect(() => Effect.fail(new RequestFailed({ reason: "decode", message: "The answer could not be read." })))
    ),
    signal === undefined ? undefined : { signal }
  )

const canRetry = (failure: ZepayFailure): boolean =>
  failure._tag === "ApiError" ? failure.retryable : failure.reason === "transport"

export const makeQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: { staleTime: 10_000, retry: (count, failure) => count < 2 && canRetry(failure) },
      mutations: { retry: false }
    }
  })

export const useSession = (): Session => useRouteContext({ from: "__root__", select: (context) => context.session })

/** What a read is about. The first word is the subject a write can mark as changed. */
export type Subject =
  | "analytics"
  | "connectors"
  | "errors"
  | "fraud"
  | "keys"
  | "merchant"
  | "payments"
  | "payouts"
  | "products"
  | "reconciliation"
  | "routing"
  | "subscriptions"
  | "webhooks"

export type ReadKey = readonly [Subject, ...ReadonlyArray<string | number | undefined>]

type Call<A> = (zepay: ZepayClient) => Effect.Effect<A, ZepayFailure>

interface ReadOptions<A> {
  readonly enabled?: boolean
  /** How soon to read again, in milliseconds, while the answer is still moving. */
  readonly every?: (data: A) => number | undefined
}

/** The business, with the name it has now. The session only knows the name it signed in with. */
export const useMerchant = (): MerchantProfile => {
  const { client, merchant } = useSession()
  return useQuery({ queryKey: ["merchant"], queryFn: ({ signal }) => run(client.merchant.get(), signal), initialData: merchant }).data
}

/** Reads something, and keeps what was on screen while a changed filter loads. */
export const useRead = <A>(key: ReadKey, call: Call<A>, { enabled = true, every }: ReadOptions<A> = {}) => {
  const { client } = useSession()
  return useQuery({
    queryKey: key,
    queryFn: ({ signal }) => run(call(client), signal),
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval: (query) => (every === undefined || query.state.data === undefined ? false : (every(query.state.data) ?? false))
  })
}

interface Page<A> {
  readonly data: ReadonlyArray<A>
  readonly hasMore: boolean
  readonly nextCursor?: string
}

/** Reads a list page by page. */
export const usePages = <A>(key: ReadKey, call: (zepay: ZepayClient, cursor: { readonly cursor?: string }) => Effect.Effect<Page<A>, ZepayFailure>) => {
  const { client } = useSession()
  return useInfiniteQuery({
    queryKey: [...key, "pages"],
    queryFn: ({ pageParam, signal }) => run(call(client, pageParam), signal),
    initialPageParam: {},
    getNextPageParam: (last: Page<A>): { readonly cursor?: string } | undefined =>
      last.hasMore && last.nextCursor !== undefined ? { cursor: last.nextCursor } : undefined,
    placeholderData: keepPreviousData
  })
}

/** Changes something, then refreshes every read about the given subjects. When the API wants the code from the seller's email, it is asked for and the same call is made again. A refusal can leave a record behind, so it refreshes too. */
export const useWrite = <A, Input = void>(
  call: (zepay: ZepayClient, input: Input) => Effect.Effect<A, ZepayFailure>,
  changes: ReadonlyArray<Subject>,
  /** Runs before anything refreshes, for a record that leaves its list once it is changed. */
  done?: (data: A) => void
) => {
  const { client } = useSession()
  const queries = useQueryClient()
  const askForCode = useContext(CodeCheck)
  return useMutation({
    mutationFn: (input: Input) =>
      run(
        call(client, input).pipe(
          Effect.catchIf(needsCode, (failure) =>
            Effect.flatMap(Effect.promise(askForCode), (confirmed) => (confirmed ? call(client, input) : Effect.fail(failure)))
          )
        )
      ),
    onSuccess: (data) => done?.(data),
    onSettled: () => Promise.all(changes.map((subject) => queries.invalidateQueries({ queryKey: [subject] })))
  })
}
