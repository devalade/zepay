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
        hint: "What this console can see of your keys, and what the v1 API does not expose yet."
      }),
      AsyncResult.matchWithError(h.queries.health, {
        onInitial: () => LoadingBlock(h, "Checking the API connection…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: health }) =>
          h.div.class("stack").children(
            Sheet(h, {
              title: "Connection",
              hint: "The console proves its key works with the cheapest authenticated call there is.",
              children: KeyValue(h, [
                ["API", health.ok ? "reachable" : "unreachable"],
                ["Version", health.version]
              ])
            }),
            Sheet(h, {
              title: "Keys this console cannot list",
              hint: "V1 has no /api_keys route, so a key list would mean inventing one.",
              children: [
                h.p.children(
                  "The dashboard needs a merchant key list with a prefix and a last-used timestamp. ",
                  "The v1 SDK exposes neither: `GET /v1/api_keys` is not part of the API definition, and every key read would have to invent a schema."
                ),
                h.p.class("hint").children(
                  "Until that route lands, the console shows the connection above and checks a key's shape below. ",
                  "It never stores a key: the field is read here and nowhere else."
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
