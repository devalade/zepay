// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { ApiError, RequestFailed, apiErrorTags } from "@zepay/sdk"
import type { RequestFailureReason } from "@zepay/sdk"
import { Effect, Option, Schema } from "effect"
import { Html } from "@effect/ui/html"
import { FailureBlock } from "../src/components/FailureBlock.ts"
import { apiFailureCopy, requestFailureCopy } from "../src/domain/failure.ts"
import { ZepayFailure } from "../src/sdk/Zepay.ts"

// One harness, every tag: the copy contract is the union, not a page.
const FailureHarness = Html.component({
  name: "FailureHarness",
  props: Schema.Struct({ failure: ZepayFailure }),
  model: Schema.Struct({}),
  message: Schema.Never
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => FailureBlock(h, h.props.failure)
})

const requestReasons: ReadonlyArray<RequestFailureReason> = [
  "transport",
  "encode",
  "invalid_url",
  "status",
  "decode",
  "schema"
]

const apiError = (type: (typeof apiErrorTags)[number]) =>
  new ApiError({
    type,
    code: `code_${type}`,
    message: `The API rejected the request with ${type}.`,
    retryable: true,
    declineCode: Option.none(),
    attemptId: Option.none(),
    traceId: "trace_typed",
    docUrl: `https://zepay.dev/docs/errors#${type}`
  })

it.effect("every API error tag renders its own title and next action", () =>
  Effect.gen(function*() {
    const titles = new Set<string>()
    for (const tag of apiErrorTags) {
      const s = yield* HtmlScene.make(FailureHarness, { failure: apiError(tag) })
      const copy = apiFailureCopy[tag]
      s.expect(HtmlLocator.role("alert")).toHaveAttributes({ "data-failure": tag })
      s.expect(Locator.text(copy.title)).toExist()
      s.expect(Locator.text(copy.action)).toExist()
      assert.notStrictEqual(copy.title, "Something went wrong")
      titles.add(copy.title)
    }
    // A repeated title would mean two tags share one message.
    assert.equal(titles.size, apiErrorTags.length)
  }))

it.effect("every request failure reason renders its own copy", () =>
  Effect.gen(function*() {
    for (const reason of requestReasons) {
      const s = yield* HtmlScene.make(FailureHarness, {
        failure: new RequestFailed({ reason, message: "The transport gave up." })
      })
      s.expect(HtmlLocator.role("alert")).toHaveAttributes({ "data-failure": `request_${reason}` })
      s.expect(Locator.text(requestFailureCopy[reason].title)).toExist()
      s.expect(Locator.text(requestFailureCopy[reason].action)).toExist()
      // The raw message is not merchant copy: it never reaches the screen.
      s.expect(Locator.text("The transport gave up.")).toBeAbsent()
    }
  }))
