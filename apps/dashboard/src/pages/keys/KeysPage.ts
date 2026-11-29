import { ApiKeyId } from "@zepay/domain"
import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { KeyValue, PageHead, Sheet } from "#components/Sheet"
import { GetHealth } from "#queries/system"

const decodeKey = Schema.decodeUnknownOption(ApiKeyId)

export const KeysPageMessage = UiSchema.TaggedEnum({
  UpdatedKeyCandidate: { value: Schema.String }
})

const verdict = (candidate: string): string => {
  if (candidate.trim() === "") {
    return "Paste a key to check its format. Nothing leaves this page."
  }
  const decoded = decodeKey(candidate.trim())
  return Option.isSome(decoded)
    ? "Valid shape: key_ followed by a 26-character Crockford ULID."
    : "Not a Zepay key id. A key id is key_ and a 26-character Crockford ULID."
}

export const KeysPageNoDeps = Html.component({
  name: "KeysPage",
  model: Schema.Struct({ candidate: Schema.String }),
  message: KeysPageMessage,
  queries: {
    health: { query: GetHealth, args: () => ({}) }
  }
}).make({
  init: () => ({ candidate: "" }),
  update: ($, message) =>
    KeysPageMessage.match(message, { UpdatedKeyCandidate: ({ value }) => $.evolve({ candidate: value }) }),
  head: () => [Head.title("API keys")],
  view: (h, model) =>
    h.div.class("page").children(
      PageHead(h, {
        title: "API keys",
        hint: "What this session can prove about your keys, and what the console cannot do yet."
      }),
      AsyncResult.matchWithError(h.queries.health, {
        onInitial: () => LoadingBlock(h, "Checking the API connection…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: health }) =>
          h.div.class("stack").children(
            Sheet(h, {
              title: "Connection",
              hint: "The console proves its key works with the cheapest authenticated read.",
              children: KeyValue(h, [
                ["API", health.ok ? "reachable" : "unreachable"],
                ["Version", health.version]
              ])
            }),
            Sheet(h, {
              title: "Key management",
              hint: "The API does not expose a key list yet.",
              children: [
                h.p.children(
                  "You can prove the key works and check the shape of a key id. ",
                  "You cannot list keys, see a prefix or a last-used time, or revoke a key from this console yet."
                ),
                h.p.class("hint").children(
                  "The secret key stays in this browser tab. It is never written to a page, a URL, or a log."
                )
              ]
            }),
            Sheet(h, {
              title: "Check a key's shape",
              hint: "Format only. It does not test whether the key is live.",
              children: [
                h.label.class("field").children(
                  h.span.children("Key"),
                  h.input
                    .attr("aria-label", "API key to check")
                    .attr("type", "password")
                    .attr("autocomplete", "off")
                    .attr("spellcheck", "false")
                    .value(model.candidate)
                    .on("input", ({ value }) => KeysPageMessage.UpdatedKeyCandidate({ value }))
                ),
                h.p.class("notice").attr("role", "status").children(verdict(model.candidate))
              ]
            })
          )
      })
    )
})

export const KeysPage = KeysPageNoDeps.pipe(Component.provide([GetHealth.layer]))
