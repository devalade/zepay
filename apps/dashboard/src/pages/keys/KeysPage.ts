import { ApiKeyId } from "@zepay/domain"
import { Component, Command, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Dialog as KitDialog } from "@effect/ui-kit"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge, Button, EmptyState, Facts, Section, SecretField, Segmented } from "@zepay/ui"
import type { Tone } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { KeysTag } from "#domain/tags"
import { ListApiKeys } from "#queries/keys"
import { GetHealth } from "#queries/system"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export const KeysPageMessage = UiSchema.TaggedEnum({
  UpdatedKeyCandidate: { value: Schema.String },
  ClickedNewKey: {},
  ClosedNewKey: {},
  SettledNewKey: { open: Schema.Boolean },
  PickedKeyKind: { kind: Schema.Literals(["secret", "publishable"]) },
  ClickedCreateKey: {},
  CompletedCreateKey: { plaintext: Schema.String },
  FailedCreateKey: { failure: ZepayFailure },
  ClickedCopyKey: { value: Schema.String },
  CopiedKey: {},
  FailedCopyKey: {},
  ClickedRevokeKey: { id: ApiKeyId },
  CompletedRevokeKey: {},
  FailedRevokeKey: { failure: ZepayFailure }
})

export type KeysPageMessage = typeof KeysPageMessage.Type

type KeyKind = "secret" | "publishable"

export class CreateApiKey extends Command.Service<CreateApiKey>()("dashboard/CreateApiKey", {
  args: { kind: Schema.Literals(["secret", "publishable"]) },
  success: KeysPageMessage,
  invalidates: () => [KeysTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ kind }) =>
        zepay.apiKeys.create({ kind }).pipe(
          Effect.match({
            onSuccess: (created) => KeysPageMessage.CompletedCreateKey({ plaintext: created.plaintext }),
            onFailure: (failure) => KeysPageMessage.FailedCreateKey({ failure })
          })
        )
    })
  )
}

export class RevokeApiKey extends Command.Service<RevokeApiKey>()("dashboard/RevokeApiKey", {
  args: { id: ApiKeyId },
  success: KeysPageMessage,
  invalidates: () => [KeysTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id }) =>
        zepay.apiKeys.revoke(id).pipe(
          Effect.match({
            onSuccess: () => KeysPageMessage.CompletedRevokeKey(),
            onFailure: (failure) => KeysPageMessage.FailedRevokeKey({ failure })
          })
        )
    })
  )
}

export class CopyApiKey extends Command.Service<CopyApiKey>()("dashboard/CopyApiKey", {
  args: { text: Schema.String },
  success: KeysPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.sync(() => ({ text }: { readonly text: string }) =>
      Effect.tryPromise({
        try: () => navigator.clipboard.writeText(text),
        catch: () => "clipboard_unavailable" as const
      }).pipe(
        Effect.match({
          onSuccess: () => KeysPageMessage.CopiedKey(),
          onFailure: () => KeysPageMessage.FailedCopyKey()
        })
      )
    )
  )
}

const decodeKey = Schema.decodeUnknownOption(ApiKeyId)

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

const kindLabel = (kind: string): string => (kind === "secret" ? "Secret key" : "Publishable key")

const kindHint = (kind: KeyKind): string =>
  kind === "secret"
    ? "For your server. Never put it in a page a shopper can see."
    : "For your payment page. Safe to show in a browser."

const dialogOf = (
  h: Html.H<KeysPageMessage>,
  model: {
    readonly keyDialog: "closed" | "new" | "revealed"
    readonly kind: KeyKind
    readonly plaintext: string
    readonly creating: boolean
    readonly copy: "idle" | "copied" | "failed"
  }
) =>
  KitDialog(h, {
    props: { open: model.keyDialog !== "closed", initialFocus: false },
    onEmit: {
      RequestedOpen: () => KeysPageMessage.ClickedNewKey(),
      RequestedClose: () => KeysPageMessage.ClosedNewKey(),
      Settled: ({ open }) => KeysPageMessage.SettledNewKey({ open })
    },
    view: (dialog) =>
      h.div.children(
        dialog.portal(h.dialog)?.children(
          dialog.viewport(h.div.class("ds-dialog-backdrop")).children(
            dialog.popup(h.div.class("ds-dialog", "ds-dialog-open")).children(
            dialog.title(h.h2.class("ds-dialog-title")).children(
              model.keyDialog === "revealed" ? "Your new test key" : "New test key"
            ),
            model.keyDialog === "revealed"
              ? h.div.children(
                  h.p.class("ds-dialog-body").children("Copy it now. It will not be shown again."),
                  h.div.class("secret-row").children(
                    h.code.class("secret-value", "secret-value-wrap").children(model.plaintext),
                    Button(h, { label: "Copy key", size: "sm", icon: "copy" }).on(
                      "click",
                      KeysPageMessage.ClickedCopyKey({ value: model.plaintext })
                    )
                  ),
                  h.p.class("ds-inline-meta").children(
                    model.copy === "copied"
                      ? "Copied to the clipboard."
                      : model.copy === "failed"
                        ? "The clipboard is not available in this browser."
                        : undefined
                  ),
                  h.div.class("ds-dialog-actions").children(
                    dialog.close(h.button.class("ds-btn ds-btn-primary").attr("type", "button")).children("Done")
                  )
                )
              : h.div.children(
                  h.p.class("ds-dialog-body").children(
                    "Test keys do not move money. Use them while you build."
                  ),
                  Segmented(h, {
                    label: "Key type",
                    value: model.kind,
                    segments: [
                      { value: "secret", label: "Secret" },
                      { value: "publishable", label: "Publishable" }
                    ],
                    onPick: (kind) => KeysPageMessage.PickedKeyKind({ kind })
                  }),
                  h.p.class("ds-inline-meta").children(kindHint(model.kind)),
                  h.div.class("ds-dialog-actions").children(
                    dialog.close(h.button.class("ds-btn").attr("type", "button")).children("Cancel"),
                    Button(h, {
                      label: model.creating ? "Creating the key" : "Create key",
                      variant: "primary",
                      type: "button",
                      loading: model.creating,
                      disabled: model.creating
                    }).on("click", KeysPageMessage.ClickedCreateKey())
                  )
                ),
          )
        )
      )
      )
  })

export const KeysPageNoDeps = Html.component({
  name: "KeysPage",
  model: Schema.Struct({
    candidate: Schema.String,
    kind: Schema.Literals(["secret", "publishable"]),
    keyDialog: Schema.Literals(["closed", "new", "revealed"]),
    plaintext: Schema.String,
    creating: Schema.Boolean,
    copy: Schema.Literals(["idle", "copied", "failed"]),
    revoking: Schema.NullOr(Schema.String),
    notice: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(ZepayFailure)
  }),
  message: KeysPageMessage,
  queries: {
    keys: { query: ListApiKeys, args: () => ({ limit: 50 }) },
    health: { query: GetHealth, args: () => ({}) }
  }
}).make({
  init: () => ({
    candidate: "",
    kind: "secret",
    keyDialog: "closed",
    plaintext: "",
    creating: false,
    copy: "idle",
    revoking: null,
    notice: null,
    failure: null
  }),
  update: ($, message) =>
    KeysPageMessage.match(message, {
      UpdatedKeyCandidate: ({ value }) => $.evolve({ candidate: value }),
      ClickedNewKey: () =>
        $.model.keyDialog === "closed"
          ? $.evolve({ keyDialog: "new", plaintext: "", copy: "idle", failure: null, notice: null })
          : $.model,
      ClosedNewKey: () => $.evolve({ keyDialog: "closed", plaintext: "", creating: false, copy: "idle" }),
      SettledNewKey: ({ open }) =>
        open ? $.model : $.evolve({ keyDialog: "closed", plaintext: "", creating: false, copy: "idle" }),
      PickedKeyKind: ({ kind }) => $.evolve({ kind }),
      ClickedCreateKey: () =>
        $.model.creating
          ? $.model
          : $.evolve({ creating: true, failure: null }).run(CreateApiKey.make({ kind: $.model.kind })),
      CompletedCreateKey: ({ plaintext }) =>
        $.evolve({ creating: false, keyDialog: "revealed", plaintext, copy: "idle" }),
      FailedCreateKey: ({ failure }) => $.evolve({ creating: false, failure }),
      ClickedCopyKey: ({ value }) => $.run(CopyApiKey.make({ text: value })),
      CopiedKey: () => $.evolve({ copy: "copied" }),
      FailedCopyKey: () => $.evolve({ copy: "failed" }),
      ClickedRevokeKey: ({ id }) =>
        $.model.revoking === null
          ? $.evolve({ revoking: id, failure: null, notice: null }).run(RevokeApiKey.make({ id }))
          : $.model,
      CompletedRevokeKey: () => $.evolve({ revoking: null, notice: "Key revoked." }),
      FailedRevokeKey: ({ failure }) => $.evolve({ revoking: null, failure })
    }),
  head: () => [Head.title("API keys")],
  view: (h, model) => {
    const result = verdict(model.candidate)
    return h.div.class("page").children(
      model.notice === null ? undefined : h.p.class("ds-notice").attr("role", "status").children(model.notice),
      model.failure === null ? undefined : FailureBlock(h, model.failure),
      AsyncResult.matchWithError(h.queries.keys, {
        onInitial: () => LoadingBlock(h, "Loading your keys…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page }) =>
          Section(h, {
            title: "Keys",
            subtitle: "Live keys are enabled by Zepay.",
            flush: true,
            actions: Button(h, {
              label: "New test key",
              variant: "primary",
              icon: "plus"
            }).on("click", KeysPageMessage.ClickedNewKey()),
            children:
              page.data.length === 0
                ? EmptyState(h, {
                    title: "No keys yet",
                    hint: "Create a test key to call the API from your server.",
                    icon: "keys"
                  })
                : h.table.class("ds-table").children(
                    h.thead.children(
                      h.tr.children(
                        h.th.children("Key"),
                        h.th.children("Mode"),
                        h.th.children("Status"),
                        h.th.class("num").children("Action")
                      )
                    ),
                    h.tbody.children(
                      page.data.map((key) =>
                        h.tr.key(key.id).children(
                          h.td.children(
                            h.div.class("ds-cell-stack").children(
                              h.span.class("ds-cell-title").children(kindLabel(key.kind)),
                              h.span.class("ds-cell-meta").children(h.code.children(`${key.prefix}…`))
                            )
                          ),
                          h.td.children(
                            Badge(h, key.mode === "test" ? "Test" : "Live", key.mode === "test" ? "neutral" : "accent")
                          ),
                          h.td.children(
                            Badge(
                              h,
                              key.status === "active" ? "Active" : "Revoked",
                              key.status === "active" ? "ok" : "neutral"
                            )
                          ),
                          h.td.class("num").children(
                            key.status === "active"
                              ? Button(h, {
                                  label: "Revoke",
                                  variant: "danger",
                                  size: "sm",
                                  loading: model.revoking === key.id
                                }).on("click", KeysPageMessage.ClickedRevokeKey({ id: key.id }))
                              : h.span.class("ds-inline-meta").children("Revoked")
                          )
                        )
                      )
                    )
                  )
          })
      }),
      AsyncResult.matchWithError(h.queries.health, {
        onInitial: () => LoadingBlock(h, "Checking the connection…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: health }) =>
          Section(h, {
            title: "Connection",
            children: Facts(h, [
              ["Service", Badge(h, health.ok ? "reachable" : "unreachable", health.ok ? "ok" : "danger")]
            ])
          })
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
          h.p.class("key-verdict").children(Badge(h, result.label, result.tone))
        )
      }),
      dialogOf(h, model)
    )
  }
})

export const KeysPage = KeysPageNoDeps.pipe(
  Component.provide([GetHealth.layer, ListApiKeys.layer, CreateApiKey.layer, RevokeApiKey.layer, CopyApiKey.layer])
)
