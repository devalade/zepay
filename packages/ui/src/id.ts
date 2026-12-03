import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Icon } from "./Icon.ts"
import { splitId } from "./primitives.ts"
import { Button as FluidButton } from "@zepay/ui/fluid/components/button"

export const IdChipMessage = UiSchema.TaggedEnum({
  RequestedCopyId: { value: Schema.String },
  CopiedId: {},
  FailedCopyId: {}
})

export type IdChipMessage = typeof IdChipMessage.Type

export class CopyToClipboard extends Command.Service<CopyToClipboard>()("ui/CopyToClipboard", {
  args: { text: Schema.String },
  success: IdChipMessage
}) {
  static readonly layer = this.toLayer(
    Effect.sync(() => ({ text }: { readonly text: string }) =>
      Effect.tryPromise({
        try: () => navigator.clipboard.writeText(text),
        catch: () => "clipboard_unavailable" as const
      }).pipe(
        Effect.match({
          onSuccess: () => IdChipMessage.CopiedId(),
          onFailure: () => IdChipMessage.FailedCopyId()
        })
      )
    )
  )
}

export const IdChipNoDeps = Html.component({
  name: "IdChip",
  props: Schema.Struct({ value: Schema.String, href: Schema.String, full: Schema.optional(Schema.Boolean) }),
  model: Schema.Struct({ copies: Schema.Int }),
  message: IdChipMessage
}).make({
  init: () => ({ copies: 0 }),
  update: ($, message) =>
    IdChipMessage.match(message, {
      RequestedCopyId: ({ value }) => $.run(CopyToClipboard.make({ text: value })),
      CopiedId: () => $.evolve({ copies: (copies) => copies + 1 }),
      FailedCopyId: () => $.model
    }),
  view: (h, model) => {
    const { prefix, tail } = h.props.full === true ? { prefix: "", tail: h.props.value } : splitId(h.props.value)
    const body = h.span.class("ds-id-text").children(
      prefix === "" ? undefined : h.span.class("ds-id-prefix").children(prefix),
      tail
    )
    return h.span.class("ds-id-wrap").children(
      h.span.class("ds-id").attr("data-tip", h.props.value).attr("tabindex", "0").children(
        h.props.href === ""
          ? body
          : h.a.class("ds-id-link").attr("href", h.props.href).children(body),
        FluidButton(h, {
          children: Icon(h, { name: model.copies > 0 ? "check" : "copy", size: 16 }),
          label: `Copy ${h.props.value}`,
          variant: "ghost",
          size: "icon-compact",
          radius: "rounded",
          onPress: IdChipMessage.RequestedCopyId({ value: h.props.value })
        })
      ),
      model.copies === 0
        ? undefined
        : h.div
            .key(String(model.copies))
            .class("ds-toast")
            .attr("role", "status")
            .attr("data-life", "true")
            .children(Icon(h, { name: "checkCircle", size: 16 }), "Copied id")
    )
  }
})

export const IdChip = IdChipNoDeps.pipe(Component.provide([CopyToClipboard.layer]))
