import type { Html } from "@effect/ui/html"
import { EmptyState, Icon } from "@zepay/ui"
import { describeFailure } from "#domain/failure"
import type { ZepayFailure } from "#sdk/Zepay"

// Every failed read or write renders here, from the typed union. The switch
// covers both members and each member's own copy table, so no state falls
// back to a generic message.
export const FailureBlock = <M>(h: Html.H<M>, failure: ZepayFailure) => {
  const described = describeFailure(failure)
  return h.div
    .class("ds-failure")
    .attr("role", "alert")
    .attr("data-failure", failure._tag === "ApiError" ? failure.type : `request_${failure.reason}`)
    .children(
      h.span.class("ds-failure-icon").children(Icon(h, { name: "alertDiamond", size: 16 })),
      h.div.class("ds-failure-copy").children(
        h.p.class("ds-failure-title").children(described.title),
        h.p.class("ds-failure-detail").children(described.detail),
        h.p.class("ds-failure-action").children(described.action),
        h.p.class("ds-failure-meta").children(
          h.code.children(described.code),
          described.traceId === undefined ? undefined : h.span.children(` · trace ${described.traceId}`),
          h.span.children(described.retryable ? " · retryable" : " · not retryable")
        )
      )
    )
}

export const LoadingBlock = <M>(h: Html.H<M>, label: string) =>
  h.div.class("ds-loading").attr("role", "status").children(
    h.span.class("ds-spinner").attr("aria-hidden", "true"),
    label
  )

// A defect is not a typed failure: the SDK's error union models the API and
// the transport, so anything else escapes the model and gets its own state.
export const DefectBlock = <M>(h: Html.H<M>, defect: unknown) =>
  h.div.class("ds-failure").attr("role", "alert").attr("data-failure", "defect").children(
    h.span.class("ds-failure-icon").children(Icon(h, { name: "alertDiamond", size: 16 })),
    h.div.class("ds-failure-copy").children(
      h.p.class("ds-failure-title").children("The console hit a defect"),
      h.p.class("ds-failure-detail").children(
        typeof defect === "object" && defect !== null && "message" in defect && typeof defect.message === "string"
          ? defect.message
          : "A non-typed defect escaped the SDK's error model."
      ),
      h.p.class("ds-failure-action").children("Reload the console and report this with the page you were on.")
    )
  )

export const EmptyBlock = <M>(h: Html.H<M>, title: string, hint: string) =>
  EmptyState(h, { title, hint, icon: "searchOff" })
