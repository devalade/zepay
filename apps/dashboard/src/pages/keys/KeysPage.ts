import { ApiKeyId } from "@zepay/domain"
import { Component, Command, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge, Button, ConfirmDialog, Drawer, EmptyState, IconButton, Section, Segmented, Toast } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { KeysTag } from "#domain/tags"
import { ListApiKeys } from "#queries/keys"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export const KeysPageMessage = UiSchema.TaggedEnum({
  ClickedNewKey: {},
  RequestedCloseNewKey: {},
  ClosedNewKey: {},
  CancelledDiscard: {},
  ConfirmedDiscard: {},
  SettledSheet: {},
  SettledNewKey: { open: Schema.Boolean },
  PickedKeyKind: { kind: Schema.Literals(["secret", "publishable"]) },
  ClickedCreateKey: {},
  CompletedCreateKey: { plaintext: Schema.String },
  FailedCreateKey: { failure: ZepayFailure },
  ClickedCopyKey: { value: Schema.String },
  CopiedKey: {},
  FailedCopyKey: {},
  ClickedRevokeKey: { id: ApiKeyId },
  CancelledRevoke: {},
  ConfirmedRevoke: {},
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

const kindLabel = (kind: string): string => (kind === "secret" ? "Secret key" : "Publishable key")

const ToastNotice = Schema.Struct({ id: Schema.Int, text: Schema.String })

type ToastNotice = typeof ToastNotice.Type

const toastOf = (h: Html.H<KeysPageMessage>, toast: ToastNotice | null) =>
  toast === null ? undefined : Toast(h, toast.text, { life: true }).key(String(toast.id))

const revokeDialog = (
  h: Html.H<KeysPageMessage>,
  key: { readonly kind: KeyKind; readonly mode: "test" | "live"; readonly prefix: string }
) =>
  ConfirmDialog(h, {
    key: "revoke-key",
    title: `Revoke ${key.mode} ${kindLabel(key.kind).toLowerCase()} ${key.prefix}…?`,
    body:
      key.mode === "live"
        ? "Live payments using it stop at once and it cannot be restored."
        : "Test calls using it stop and it cannot be restored.",
    confirm: "Revoke key",
    cancel: "Keep key",
    danger: true,
    onCancel: KeysPageMessage.CancelledRevoke(),
    onConfirm: KeysPageMessage.ConfirmedRevoke(),
    onSettled: KeysPageMessage.SettledSheet()
  })

const closedSheet = (model: {
  readonly keyDialog: "closed" | "new" | "revealed"
  readonly kind: KeyKind
  readonly plaintext: string
  readonly creating: boolean
  readonly copy: "idle" | "copied" | "failed"
  readonly dirty: boolean
  readonly confirmClose: boolean
  readonly revokeCandidate: ApiKeyId | null
  readonly revoking: string | null
  readonly notice: ToastNotice | null
  readonly failure: ZepayFailure | null
}) => ({
  ...model,
  keyDialog: "closed" as const,
  plaintext: "",
  creating: false,
  copy: "idle" as const,
  dirty: false,
  confirmClose: false,
  failure: null,
  notice:
    model.keyDialog === "revealed"
      ? { id: (model.notice?.id ?? 0) + 1, text: "Test key created." }
      : model.notice
})

const kindHint = (kind: KeyKind): string =>
  kind === "secret"
    ? "For your server. Never put it in a page a shopper can see."
    : "For your payment page. Safe to show in a browser."

const keySheet = (
  h: Html.H<KeysPageMessage>,
  model: {
    readonly keyDialog: "closed" | "new" | "revealed"
    readonly kind: KeyKind
    readonly plaintext: string
    readonly creating: boolean
    readonly copy: "idle" | "copied" | "failed"
    readonly failure: ZepayFailure | null
  }
) =>
  Drawer(h, {
    key: "new-test-key",
    open: model.keyDialog !== "closed",
    title: model.keyDialog === "revealed" ? "Your new test key" : "New test key",
    subtitle:
      model.keyDialog === "revealed"
        ? "Copy it now. It will not be shown again."
        : "Test keys do not move money. Use them while you build.",
    onClose: () => KeysPageMessage.RequestedCloseNewKey(),
    onOpen: () => KeysPageMessage.ClickedNewKey(),
    onSettled: () => KeysPageMessage.SettledNewKey({ open: model.keyDialog !== "closed" }),
    body:
      model.keyDialog === "revealed"
        ? h.div.class("stack").children(
            h.div.class("secret-row").children(
              h.code.class("secret-value", "secret-value-wrap").children(model.plaintext),
              IconButton(h, {
                icon: "copy",
                label: "Copy key",
                tooltip: "Copy this key"
              }).on(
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
            )
          )
        : h.div.class("stack").children(
            model.failure === null ? undefined : FailureBlock(h, model.failure),
            Segmented(h, {
              label: "Key type",
              value: model.kind,
              segments: [
                { value: "secret", label: "Secret" },
                { value: "publishable", label: "Publishable" }
              ],
              onPick: (kind) => KeysPageMessage.PickedKeyKind({ kind })
            }),
            h.p.class("ds-inline-meta").children(kindHint(model.kind))
          ),
    footer:
      model.keyDialog === "revealed"
        ? [
            Button(h, { label: "Done", variant: "primary" }).on(
              "click",
              KeysPageMessage.ClosedNewKey()
            )
          ]
        : [
            IconButton(h, {
              icon: "close",
              label: "Cancel",
              tooltip: "Close without creating a key",
              variant: "ghost"
            }).on("click", KeysPageMessage.RequestedCloseNewKey()),
            Button(h, {
              label: "Create key",
              variant: "primary",
              type: "button",
              loading: model.creating,
              disabled: model.creating
            }).on("click", KeysPageMessage.ClickedCreateKey())
          ]
  })

export const KeysPageNoDeps = Html.component({
  name: "KeysPage",
  model: Schema.Struct({
    kind: Schema.Literals(["secret", "publishable"]),
    keyDialog: Schema.Literals(["closed", "new", "revealed"]),
    plaintext: Schema.String,
    creating: Schema.Boolean,
    copy: Schema.Literals(["idle", "copied", "failed"]),
    dirty: Schema.Boolean,
    confirmClose: Schema.Boolean,
    revokeCandidate: Schema.NullOr(ApiKeyId),
    revoking: Schema.NullOr(Schema.String),
    notice: Schema.NullOr(ToastNotice),
    failure: Schema.NullOr(ZepayFailure)
  }),
  message: KeysPageMessage,
  queries: {
    keys: { query: ListApiKeys, args: () => ({ limit: 50 }) }
  }
}).make({
  init: () => ({
    kind: "secret",
    keyDialog: "closed",
    plaintext: "",
    creating: false,
    copy: "idle",
    dirty: false,
    confirmClose: false,
    revokeCandidate: null,
    revoking: null,
    notice: null,
    failure: null
  }),
  update: ($, message) =>
    KeysPageMessage.match(message, {
      ClickedNewKey: () =>
        $.model.keyDialog === "closed"
          ? $.evolve({
              keyDialog: "new",
              kind: "secret",
              plaintext: "",
              copy: "idle",
              dirty: false,
              confirmClose: false,
              failure: null
            })
          : $.model,
      RequestedCloseNewKey: () =>
        $.model.keyDialog === "new" && $.model.dirty
          ? $.evolve({ confirmClose: true })
          : $.set(closedSheet($.model)),
      ClosedNewKey: () => $.set(closedSheet($.model)),
      CancelledDiscard: () => $.evolve({ confirmClose: false }),
      ConfirmedDiscard: () => $.set(closedSheet($.model)),
      SettledSheet: () => $.model,
      SettledNewKey: ({ open }) =>
        open || $.model.keyDialog === "closed" ? $.model : $.set(closedSheet($.model)),
      PickedKeyKind: ({ kind }) => $.evolve({ kind, dirty: kind !== "secret" }),
      ClickedCreateKey: () =>
        $.model.creating
          ? $.model
          : $.evolve({ creating: true, failure: null }).run(CreateApiKey.make({ kind: $.model.kind })),
      CompletedCreateKey: ({ plaintext }) =>
        $.evolve({ creating: false, keyDialog: "revealed", plaintext, copy: "idle", dirty: false }),
      FailedCreateKey: ({ failure }) => $.evolve({ creating: false, failure }),
      ClickedCopyKey: ({ value }) => $.run(CopyApiKey.make({ text: value })),
      CopiedKey: () => $.evolve({ copy: "copied" }),
      FailedCopyKey: () => $.evolve({ copy: "failed" }),
      ClickedRevokeKey: ({ id }) =>
        $.model.revoking === null ? $.evolve({ revokeCandidate: id }) : $.model,
      CancelledRevoke: () => $.evolve({ revokeCandidate: null }),
      ConfirmedRevoke: () => {
        const id = $.model.revokeCandidate
        return id === null || $.model.revoking !== null
          ? $.model
          : $.evolve({ revokeCandidate: null, revoking: id, failure: null }).run(RevokeApiKey.make({ id }))
      },
      CompletedRevokeKey: () =>
        $.evolve({
          revoking: null,
          notice: { id: ($.model.notice?.id ?? 0) + 1, text: "Key revoked." }
        }),
      FailedRevokeKey: ({ failure }) => $.evolve({ revoking: null, failure })
    }),
  head: () => [Head.title("API keys")],
  view: (h, model) => {
    const candidate = AsyncResult.isSuccess(h.queries.keys)
      ? h.queries.keys.value.data.find((key) => key.id === model.revokeCandidate)
      : undefined
    return h.div.class("page").children(
      toastOf(h, model.notice),
      model.failure === null || model.keyDialog !== "closed" ? undefined : FailureBlock(h, model.failure),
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
                              ? IconButton(h, {
                                icon: "trash",
                                label: "Revoke",
                                tooltip: "Revoke this key",
                                variant: "danger",
                                disabled: model.revoking === key.id
                              }).on("click", KeysPageMessage.ClickedRevokeKey({ id: key.id }))
                              : h.span.class("ds-inline-meta").children("Revoked")
                          )
                        )
                      )
                    )
                  )
          })
      }),
      keySheet(h, model),
      candidate === undefined ? undefined : revokeDialog(h, candidate),
      model.confirmClose
        ? ConfirmDialog(h, {
            key: "discard-new-key",
            title: "Discard this key?",
            body: "The key type you picked will not be created.",
            confirm: "Discard",
            onCancel: KeysPageMessage.CancelledDiscard(),
            onConfirm: KeysPageMessage.ConfirmedDiscard(),
            onSettled: KeysPageMessage.SettledSheet()
          })
        : undefined
    )
  }
})

export const KeysPage = KeysPageNoDeps.pipe(
  Component.provide([ListApiKeys.layer, CreateApiKey.layer, RevokeApiKey.layer, CopyApiKey.layer])
)
