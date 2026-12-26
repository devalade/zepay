import { Headline } from "@zepay/kit/parts/headline"
import { Toaster } from "@zepay/kit/ui/sonner"
import { ErrorList } from "#pages/developers/ErrorList.tsx"

/** The errors for someone who is not signed in: an error's own address must explain it to anybody. */
export const ErrorDocs = ({ asked }: { readonly asked: string }) => (
  <main className="mx-auto h-dvh max-w-5xl overflow-y-auto bg-background pb-10 md:my-2 md:h-[calc(100dvh-1rem)] md:rounded-2xl md:shadow-sheet">
    <title>Errors · Zepay</title>
    <Headline lead="Every Zepay error has a code." rest="Find yours and what to do about it." />
    <ErrorList asked={asked} />
    <Toaster position="bottom-center" />
  </main>
)
