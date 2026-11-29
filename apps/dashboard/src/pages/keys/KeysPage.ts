import { ApiKeyId } from "@zepay/domain"
import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge, Facts, PageHead, Section, SecretField } from "@zepay/ui"
import type { Tone } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { GetHealth } from "#queries/system"

const decodeKey = Schema.decodeUnknownOption(ApiKeyId)

export const KeysPageMessage = UiSchema.TaggedEnum({
  UpdatedKeyCandidate: { value: Schema.String }
})

interface Verdict {
  readonly label: string
  readonly tone: Tone
}

const verdict = (candidate: string): Verdict => {
  if (candidate.trim() === "") {
    return { label: "Paste a key to check it", tone: "neutral" }
  }
  const decoded = decodeKey(candidate.trim())
  return Option.isSome(decoded)
    ? { label: "Looks like a Zepay key id", tone: "ok" }
    : { label: "Not a Zepay key id", tone: "danger" }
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
  view: (h, model) => {
    const result = verdict(model.candidate)
    return h.div.class("page").children(
      PageHead(h, {
        title: "API keys"
      }),
      AsyncResult.matchWithError(h.queries.health, {
        onInitial: () => LoadingBlock(h, "Checking the connection…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: health }) =>
          h.div.class("stack").children(
            Section(h, {
              title: "Connection",
              children: Facts(h, [
                ["Service", Badge(h, health.ok ? "reachable" : "unreachable", health.ok ? "ok" : "danger")]
              ])
            }),
            Section(h, {
              title: "Check a key",
              subtitle: "Format only, not whether it works.",
              children: h.div.class("key-check").children(
                SecretField(h, {
                  key: "candidate",
                  props: {
                    name: "candidate-key",
                    label: "Key",
                    value: model.candidate,
                    hint: "Nothing leaves this page.",
                    invalid: "",
                    placeholder: "key_…",
                    autoComplete: "off"
                  },
                  onEmit: ({ value }) => KeysPageMessage.UpdatedKeyCandidate({ value })
                }),
                h.p.class("key-verdict").children(
                  Badge(h, result.label, result.tone)
                )
              )
            }),
            Section(h, {
              title: "Key management",
              children: h.p.class("ds-inline-meta").children(
                "Listing, viewing or revoking keys is not available yet."
              )
            })
          )
      })
    )
  }
})

export const KeysPage = KeysPageNoDeps.pipe(Component.provide([GetHealth.layer]))
