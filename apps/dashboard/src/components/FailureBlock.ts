import type { Html } from "@effect/ui/html"
import { describeFailure } from "#domain/failure"
import type { ZepayFailure } from "#sdk/Zepay"
import { AlertIcon } from "./Icons.ts"

// Every failed read or write renders here, from the typed union. The switch
// covers both members and each member's own copy table, so no state falls
// back to a generic message.
export const FailureBlock = <M>(h: Html.H<M>, failure: ZepayFailure) => {
  const described = describeFailure(failure)
  return h.div
    .class("failure")
    .attr("role", "alert")
    .attr("data-failure", failure._tag === "ApiError" ? failure.type : `request_${failure.reason}`)
    .children(
      h.div.class("failure-head").children(
        h.span.class("failure-icon").children(AlertIcon(h)),
        h.div.class("failure-copy").children(
          h.p.class("failure-title").children(described.title),
          h.p.class("failure-detail").children(described.detail),
          h.p.class("failure-action").children(described.action),
          h.p.class("failure-meta").children(
            h.code.children(described.code),
            described.traceId === undefined ? undefined : h.span.children(` · trace ${described.traceId}`),
            h.span.children(described.retryable ? " · retryable" : " · not retryable")
          )
        )
      )
    )
}

export const LoadingBlock = <M>(h: Html.H<M>, label: string) =>
  h.p.class("loading").attr("role", "status").children(label)

// A defect is not a typed failure: the SDK's error union models the API and
// the transport, so anything else escapes the model and gets its own state.
export const DefectBlock = <M>(h: Html.H<M>, defect: unknown) =>
  h.div.class("failure").attr("role", "alert").attr("data-failure", "defect").children(
    h.div.class("failure-head").children(
      h.span.class("failure-icon").children(AlertIcon(h)),
      h.div.class("failure-copy").children(
        h.p.class("failure-title").children("The console hit a defect"),
        h.p.class("failure-detail").children(
          typeof defect === "object" && defect !== null && "message" in defect && typeof defect.message === "string"
            ? defect.message
            : "A non-typed defect escaped the SDK's error model."
        ),
        h.p.class("failure-action").children("Reload the console and report this with the page you were on.")
      )
    )
  )

export const EmptyBlock = <M>(h: Html.H<M>, title: string, hint: string) =>
  h.div.class("empty").children(
    h.p.class("empty-title").children(title),
    h.p.class("hint").children(hint)
  )
