import {
  MismatchKind as MismatchKindSchema,
  MismatchState as MismatchStateSchema,
  ReconciliationMismatchId,
  mismatchKinds
} from "@zepay/domain"
import type {
  MismatchKind,
  MismatchSide,
  MismatchState,
  ReconciliationMismatch,
  ReconciliationSubject
} from "@zepay/domain"
import type { ReconciliationRun, ReconciliationMismatchCounts } from "@zepay/api-spec"
import { Command, Component, Head, Mount, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Badge,
  Button,
  ConfirmDialog,
  countLabel,
  DateField,
  Drawer,
  EmptyState,
  Facts,
  Icon,
  IconButton,
  IdChip,
  SelectField,
  Skeleton,
  TabBar,
  TextField,
  Toast
} from "@zepay/ui"
import type { Tone } from "@zepay/ui"
import type { TabItem } from "@zepay/ui"
import { DefectBlock, FailureBlock } from "#components/FailureBlock"
import { ProviderName } from "#components/ProviderName"
import { ReachedEnd } from "#components/ReachedEnd"
import { formatAmount, formatCount, formatMoment } from "#domain/money"
import { ReconciliationTag } from "#domain/tags"
import { ListConnectors } from "#queries/connectors"
import {
  GetReconciliationMismatchCounts,
  ListReconciliationRuns,
  PageReconciliationMismatches
} from "#queries/reconciliation"
import { Zepay, ZepayFailure } from "#sdk/Zepay"
import { AppRoute, ReconciliationRoute } from "../../routes.ts"
import type { ReconciliationRouteValue } from "../../routes.ts"

const pageSize = 10

type TabValue = MismatchState

const decodeKind = Schema.decodeUnknownOption(MismatchKindSchema)
const decodeState = Schema.decodeUnknownOption(MismatchStateSchema)
const decodeMismatchId = Schema.decodeUnknownOption(ReconciliationMismatchId)

const patch = (route: ReconciliationRouteValue, search: Record<string, string | undefined>) =>
  Router.patchSearch(AppRoute, route, search).pipe(Command.asNoop)

const kindLabels: Record<MismatchKind, string> = {
  status_differs: "Status differs",
  amount_differs: "Amount differs",
  fee_differs: "Fee differs",
  missing_at_provider: "Missing at provider",
  missing_in_zepay: "Missing in Zepay"
}

const kindTone: Record<MismatchKind, Tone> = {
  status_differs: "danger",
  amount_differs: "danger",
  fee_differs: "warn",
  missing_at_provider: "warn",
  missing_in_zepay: "danger"
}

const subjectLabels: Record<ReconciliationSubject, string> = {
  payin: "Payment",
  payout: "Payout",
  refund: "Refund"
}

const runTone: Record<ReconciliationRun["state"], Tone> = {
  pending: "neutral",
  running: "warn",
  completed: "ok",
  failed: "danger"
}

const sideAmount = (side: MismatchSide): string =>
  side.amountMinor === undefined
    ? "Not recorded"
    : side.currency === undefined
      ? formatCount(Number(side.amountMinor))
      : formatAmount(side.amountMinor, side.currency)

const sideFee = (side: MismatchSide): string =>
  side.feeMinor === undefined
    ? "Not recorded"
    : side.currency === undefined
      ? formatCount(Number(side.feeMinor))
      : formatAmount(side.feeMinor, side.currency)

const sideStatus = (side: MismatchSide): string => {
  if (side.status === undefined) {
    return "Not recorded"
  }
  const words = side.status.replaceAll("_", " ")
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`
}

const today = (): string => new Date().toISOString().slice(0, 10)

export const ReconciliationPageMessage = UiSchema.TaggedEnum({
  PickedTab: { value: Schema.String },
  PickedKind: { value: Schema.String },
  ClearedRun: {},
  OpenedMismatch: { id: Schema.String },
  RequestedCloseMismatch: {},
  ClosedMismatch: {},
  CancelledDiscard: {},
  ConfirmedDiscard: {},
  SettledSheet: {},
  UpdatedNote: { value: Schema.String },
  UpdatedDate: { value: Schema.String },
  ClickedRun: {},
  StartedRun: { runs: Schema.Int },
  FailedRun: { failure: ZepayFailure },
  ClickedResolve: {},
  CompletedResolve: {},
  FailedResolve: { failure: ZepayFailure },
  ReachedListEnd: {},
  RetriedLoad: {}
})

export class StartReconciliation extends Command.Service<StartReconciliation>()(
  "dashboard/StartReconciliation",
  {
    args: { date: Schema.String },
    success: ReconciliationPageMessage,
    invalidates: () => [ReconciliationTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ date }) =>
        zepay.reconciliation.start({ date }).pipe(
          Effect.match({
            onSuccess: (started) => ReconciliationPageMessage.StartedRun({ runs: started.runs.length }),
            onFailure: (failure) => ReconciliationPageMessage.FailedRun({ failure })
          })
        )
    })
  )
}

export class ResolveReconciliationMismatch extends Command.Service<ResolveReconciliationMismatch>()(
  "dashboard/ResolveReconciliationMismatch",
  {
    args: { id: ReconciliationMismatchId, note: Schema.String },
    success: ReconciliationPageMessage,
    invalidates: () => [ReconciliationTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id, note }) =>
        zepay.reconciliation.resolve(id, { note }).pipe(
          Effect.match({
            onSuccess: () => ReconciliationPageMessage.CompletedResolve(),
            onFailure: (failure) => ReconciliationPageMessage.FailedResolve({ failure })
          })
        )
    })
  )
}

const tabOf = (
  counts: ReconciliationMismatchCounts | undefined,
  active: TabValue
): ReadonlyArray<TabItem<TabValue>> => {
  const withCount = (value: TabValue, label: string, count: number): TabItem<TabValue> =>
    counts === undefined ? { value, label } : { value, label, count }
  const items: ReadonlyArray<TabItem<TabValue> & { readonly count?: number }> = [
    withCount("open", "Open", counts?.open ?? 0),
    withCount("resolved", "Resolved", counts?.resolved ?? 0)
  ]
  return items.filter((tab) => tab.value === active || counts === undefined || (tab.count ?? 0) > 0)
}

const kindItems = [
  { value: "", label: "Every kind" },
  ...mismatchKinds.map((kind) => ({ value: kind, label: kindLabels[kind] }))
]

export const ReconciliationPageNoDeps = Html.component({
  name: "ReconciliationPage",
  props: Schema.Struct({ route: ReconciliationRoute }),
  model: Schema.Struct({
    selected: Schema.NullOr(Schema.String),
    confirmClose: Schema.Boolean,
    note: Schema.String,
    date: Schema.String,
    problem: Schema.NullOr(Schema.String),
    notice: Schema.NullOr(Schema.Struct({ id: Schema.Int, text: Schema.String })),
    failure: Schema.NullOr(ZepayFailure)
  }),
  message: ReconciliationPageMessage,
  queries: {
    runs: { query: ListReconciliationRuns, args: () => ({ limit: 20 }) },
    mismatches: {
      query: PageReconciliationMismatches,
      args: ({ props }) => {
        const { run, kind, state } = props.route.search
        return {
          limit: pageSize,
          state: state ?? "open",
          ...(run === undefined ? undefined : { run }),
          ...(kind === undefined ? undefined : { kind })
        }
      },
      dropPrevious: true
    },
    counts: {
      query: GetReconciliationMismatchCounts,
      args: ({ props }) => {
        const { run, kind } = props.route.search
        return {
          ...(run === undefined ? undefined : { run }),
          ...(kind === undefined ? undefined : { kind })
        }
      }
    },
    connectors: { query: ListConnectors, args: () => ({}) }
  }
}).make({
  init: () => ({
    selected: null,
    confirmClose: false,
    note: "",
    date: today(),
    problem: null,
    notice: null,
    failure: null
  }),
  update: ($, message) =>
    ReconciliationPageMessage.match(message, {
      PickedTab: ({ value }) =>
        $.run(patch($.props.route, { state: Option.getOrUndefined(decodeState(value)) })),
      PickedKind: ({ value }) =>
        $.run(patch($.props.route, { kind: Option.getOrUndefined(decodeKind(value)) })),
      ClearedRun: () => $.run(patch($.props.route, { run: undefined })),
      OpenedMismatch: ({ id }) =>
        $.evolve({ selected: id, confirmClose: false, note: "", problem: null, failure: null }),
      RequestedCloseMismatch: () =>
        $.model.note.trim() === ""
          ? $.evolve({ selected: null, confirmClose: false, note: "", problem: null, failure: null })
          : $.evolve({ confirmClose: true }),
      ClosedMismatch: () =>
        $.evolve({ selected: null, confirmClose: false, note: "", problem: null, failure: null }),
      CancelledDiscard: () => $.evolve({ confirmClose: false }),
      ConfirmedDiscard: () =>
        $.evolve({ selected: null, confirmClose: false, note: "", problem: null, failure: null }),
      SettledSheet: () => $.model,
      UpdatedNote: ({ value }) => $.evolve({ note: value, problem: null }),
      UpdatedDate: ({ value }) => $.evolve({ date: value }),
      ClickedRun: () => {
        const day = $.model.date.trim()
        if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) {
          return $.evolve({ notice: { id: ($.model.notice?.id ?? 0) + 1, text: "Write the day as 2026-11-29." } })
        }
        return $.evolve({ notice: null, failure: null }).run(
          StartReconciliation.make({ date: day })
        )
      },
      StartedRun: ({ runs }) =>
        $.evolve({
          notice: {
            id: ($.model.notice?.id ?? 0) + 1,
            text: `Reconciliation started for ${countLabel(runs, "provider account")}.`
          }
        }),
      FailedRun: ({ failure }) => $.evolve({ failure }),
      ClickedResolve: () => {
        const id =
          $.model.selected === null ? Option.none() : decodeMismatchId($.model.selected)
        if (Option.isNone(id)) {
          return $.model
        }
        if ($.model.note.trim() === "") {
          return $.evolve({ problem: "Add a note that says what was decided." })
        }
        return $.evolve({ notice: null, failure: null }).run(
          ResolveReconciliationMismatch.make({ id: id.value, note: $.model.note.trim() })
        )
      },
      CompletedResolve: () =>
        $.evolve({
          selected: null,
          confirmClose: false,
          note: "",
          problem: null,
          notice: { id: ($.model.notice?.id ?? 0) + 1, text: "Difference resolved." }
        }),
      FailedResolve: ({ failure }) => $.evolve({ failure }),
      ReachedListEnd: () => {
        const result = $.queries.mismatches
        return AsyncResult.isSuccess(result) && result.value.more._tag === "Available"
          ? $.loadMore("mismatches")
          : $.model
      },
      RetriedLoad: () => $.loadMore("mismatches")
    }),
  head: () => [Head.title("Reconciliation")],
  view: (h, model) => {
    const search = h.props.route.search
    const activeTab: TabValue = search.state ?? "open"
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const counts = AsyncResult.isSuccess(h.queries.counts) ? h.queries.counts.value : undefined
    const runs = AsyncResult.isSuccess(h.queries.runs) ? h.queries.runs.value.data : []
    const selectedRun = runs.find((run) => run.id === search.run)
    const items: ReadonlyArray<ReconciliationMismatch> = AsyncResult.isSuccess(h.queries.mismatches)
      ? h.queries.mismatches.value.items
      : []
    const selected =
      model.selected === null ? undefined : items.find((mismatch) => mismatch.id === model.selected)

    const runForm = h.div.class("recon-run-form").children(
      DateField(h, {
        key: "reconciliation-day",
        props: { label: "Day", value: model.date, hint: "", hideLabel: true },
        onEmit: { Picked: ({ date }) => ReconciliationPageMessage.UpdatedDate({ value: date }) }
      }),
      IconButton(h, {
        icon: "reload",
        label: "Run now",
        tooltip: "Run this day now"
      }).on("click", ReconciliationPageMessage.ClickedRun())
    )

    const daysTable = (rows: ReadonlyArray<ReconciliationRun>) =>
      rows.length === 0
        ? EmptyState(h, {
            title: "No reconciliation runs yet",
            hint: "",
            icon: "checkCircle"
          })
        : h.table.class("ds-table", "recon-table", "recon-days").children(
            h.thead.children(
              h.tr.children(
                h.th.children("Day"),
                h.th.children("Provider"),
                h.th.class("num").children("Checked"),
                h.th.class("num").children("Matched"),
                h.th.class("num").children("Differences"),
                h.th.children("State")
              )
            ),
            h.tbody.children(
              rows.map((run) =>
                h.tr.key(run.id).children(
                  h.td.children(
                    h.a
                      .class("ds-cell-link")
                      .attr("href", AppRoute.print(AppRoute.Reconciliation({ search: { run: run.id } })))
                      .children(run.day)
                  ),
                  h.td.children(
                    h.span.class("ds-inline-meta").children(
                      ProviderName(h, { accounts, accountId: run.connectorAccountId })
                    )
                  ),
                  h.td.class("num").children(formatCount(run.checked)),
                  h.td.class("num").children(formatCount(run.matched)),
                  h.td.class("num").children(formatCount(run.mismatches)),
                  h.td.children(Badge(h, run.state, runTone[run.state]))
                )
              )
            )
          )

    const bar = h.div.class("list-bar").children(
      TabBar(h, {
        label: "Difference state",
        value: activeTab,
        items: tabOf(counts, activeTab),
        onPick: (value) => ReconciliationPageMessage.PickedTab({ value }),
        keepInView: true
      }),
      h.div.class("list-bar-filters").children(
        SelectField(h, {
          key: "kind",
          props: {
            name: "reconciliation-kind",
            label: "Difference kind",
            value: search.kind ?? "",
            placeholder: "Every kind",
            hint: "",
            invalid: "",
            compact: true,
            disabled: false,
            hideLabel: true,
            items: kindItems
          },
          onEmit: ({ value }) => ReconciliationPageMessage.PickedKind({ value })
        }),
        selectedRun === undefined
          ? undefined
          : h.a
              .class("ds-btn ds-btn-sm ds-btn-ghost")
              .attr("href", AppRoute.print(AppRoute.Reconciliation({ search: { state: activeTab } })))
              .children(Icon(h, { name: "close", size: 16 }), selectedRun.day)
      )
    )

    const table = (rows: ReadonlyArray<ReconciliationMismatch>, loading: boolean) =>
      h.table.class("ds-table", "recon-table", "recon-mismatches").children(
        h.thead.children(
          h.tr.children(
            h.th.children("Difference"),
            h.th.children("Record"),
            h.th.children("Provider"),
            h.th.children("Day"),
            h.th.children("")
          )
        ),
        h.tbody.children(
          rows.map((mismatch) =>
            h.tr.key(mismatch.id).children(
              h.td.children(Badge(h, kindLabels[mismatch.kind], kindTone[mismatch.kind])),
              h.td.children(
                h.span.class("ds-inline-meta").children(
                  `${subjectLabels[mismatch.subject]} ${mismatch.reference}`
                )
              ),
              h.td.children(
                h.span.class("ds-inline-meta").children(
                  ProviderName(h, { accounts, accountId: mismatch.connectorAccountId })
                )
              ),
              h.td.children(h.span.class("ds-inline-meta").children(mismatch.day)),
              h.td.class("num").children(
                IconButton(h, {
                  label: `View ${kindLabels[mismatch.kind].toLowerCase()} for ${mismatch.reference}`,
                  icon: "eye",
                  tooltip: "Open this difference",
                  variant: "ghost"
                }).on("click", ReconciliationPageMessage.OpenedMismatch({ id: mismatch.id }))
              )
            )
          ),
          loading
            ? Array.from({ length: 3 }, (_, index) =>
                h.tr.key(`skeleton-${index}`).class("ds-skeleton-row").attr("aria-hidden", "true").children(
                  h.td.children(Skeleton(h, { width: "110px", height: "10px" })),
                  h.td.children(Skeleton(h, { width: "160px", height: "10px" })),
                  h.td.children(Skeleton(h, { width: "90px", height: "10px" })),
                  h.td.children(Skeleton(h, { width: "70px", height: "10px" })),
                  h.td
                )
              )
            : undefined
        )
      )

    const sheetBody = (mismatch: ReconciliationMismatch) =>
      h.div.class("stack").children(
        h.div.class("recon-sides").children(
          h.div.class("recon-side").children(
            h.h3.class("recon-side-title").children("Zepay"),
            Facts(h, [
              ["Status", sideStatus(mismatch.zepay)],
              ["Amount", sideAmount(mismatch.zepay)],
              ["Fee", sideFee(mismatch.zepay)]
            ])
          ),
          h.div.class("recon-side").children(
            h.h3.class("recon-side-title").children(
              ProviderName(h, { accounts, accountId: mismatch.connectorAccountId, size: 20 })
            ),
            Facts(h, [
              ["Status", sideStatus(mismatch.provider)],
              ["Amount", sideAmount(mismatch.provider)],
              ["Fee", sideFee(mismatch.provider)]
            ])
          )
        ),
        Facts(h, [
          ["Day", mismatch.day],
          ["Reference", mismatch.reference],
          ...(mismatch.paymentId === undefined
            ? []
            : [
                [
                  "Payment",
                  IdChip(h, {
                    key: "recon-payment",
                    props: {
                      value: mismatch.paymentId,
                      href: AppRoute.print(AppRoute.Payment({ params: { id: mismatch.paymentId } }))
                    }
                  })
                ] as const
              ]),
          ...(mismatch.refundId === undefined
            ? []
            : [
                [
                  "Refund",
                  IdChip(h, {
                    key: "recon-refund",
                    props: {
                      value: mismatch.refundId,
                      href: AppRoute.print(AppRoute.Refund({ params: { id: mismatch.refundId } }))
                    }
                  })
                ] as const
              ]),
          ...(mismatch.state === "resolved" && mismatch.resolvedAt !== undefined
            ? [
                [
                  "Resolved",
                  `${mismatch.note ?? "No note"} · ${formatMoment(mismatch.resolvedAt)}`
                ] as const
              ]
            : [])
        ]),
        model.problem === null
          ? undefined
          : h.p.class("ds-error").attr("role", "alert").children(model.problem),
        model.failure === null ? undefined : FailureBlock(h, model.failure),
        mismatch.state === "open"
          ? TextField(h, {
              name: "reconciliation-note",
              label: "What did you decide?",
              value: model.note,
              placeholder: "For example: the provider settled late, no money is missing.",
              maxLength: 240,
              required: true,
              onInput: (value) => ReconciliationPageMessage.UpdatedNote({ value })
            })
          : undefined
      )

    return h.div.class("page").children(
      model.notice === null
        ? undefined
        : Toast(h, model.notice.text, { life: true }).key(String(model.notice.id)),
      selected === undefined && model.failure !== null ? FailureBlock(h, model.failure) : undefined,
      h.section.class("ds-card").children(
        h.header.class("ds-section-head").children(
          h.div.class("ds-section-copy").children(h.h2.class("ds-section-title").children("Days")),
          h.div.class("ds-section-actions").children(runForm)
        ),
        h.div.class("ds-table-scroll").children(
          AsyncResult.matchWithError(h.queries.runs, {
            onInitial: () => Skeleton(h, { width: "100%", height: "44px" }),
            onError: (error) => FailureBlock(h, error),
            onDefect: (defect) => DefectBlock(h, defect),
            onSuccess: ({ value }) => daysTable(value.data)
          })
        )
      ),
      h.section.class("ds-card", "list-card").children(
        bar,
        h.div.class("ds-table-scroll").children(
          AsyncResult.matchWithError(h.queries.mismatches, {
            onInitial: () => table([], true),
            onError: (error) => FailureBlock(h, error),
            onDefect: (defect) => DefectBlock(h, defect),
            onSuccess: ({ value }) =>
              value.pages.length === 1 && value.items.length === 0 && value.more._tag === "End"
                ? EmptyState(h, {
                    title:
                      activeTab === "open"
                        ? "Every record matches its provider"
                        : "No difference has been resolved yet",
                    hint: "",
                    icon: "checkCircle"
                  })
                : table(value.items, value.more._tag === "Loading")
          })
        ),
        AsyncResult.matchWithError(h.queries.mismatches, {
          onInitial: () => undefined,
          onError: () => undefined,
          onDefect: () => undefined,
          onSuccess: ({ value }) => {
            switch (value.more._tag) {
              case "Available":
                return h.div
                  .class("list-sentinel")
                  .attr("aria-hidden", "true")
                  .onMount(
                    ReachedEnd({}).pipe(Mount.map(() => ReconciliationPageMessage.ReachedListEnd()))
                  )
              case "Loading":
                return h.div.class("list-end").attr("aria-busy", "true").children("Loading more differences…")
              case "End":
                return h.div.class("list-end").children("That's everything.")
              case "Failed":
                return h.div.class("list-end", "is-error").children(
                  h.span.children("The next page did not load."),
                  IconButton(h, {
                    icon: "reload",
                    label: "Retry",
                    tooltip: "Load the next page again",
                    variant: "ghost"
                  }).on(
                    "click",
                    ReconciliationPageMessage.RetriedLoad()
                  )
                )
            }
          }
        })
      ),
      selected === undefined
        ? undefined
        : Drawer(h, {
            key: selected.id,
            open: true,
            title: kindLabels[selected.kind],
            subtitle: `${subjectLabels[selected.subject]} · ${selected.day}`,
            onClose: () => ReconciliationPageMessage.RequestedCloseMismatch(),
            onOpen: () => ReconciliationPageMessage.SettledSheet(),
            onSettled: () => ReconciliationPageMessage.SettledSheet(),
            body: sheetBody(selected),
            footer:
              selected.state === "open"
                ? [
                    IconButton(h, {
                      icon: "close",
                      label: "Cancel",
                      tooltip: "Close without resolving",
                      variant: "ghost"
                    }).on("click", ReconciliationPageMessage.RequestedCloseMismatch()),
                    Button(h, { label: "Resolve", variant: "primary", icon: "check" }).on(
                      "click",
                      ReconciliationPageMessage.ClickedResolve()
                    )
                  ]
                : undefined
          }),
      model.confirmClose
        ? ConfirmDialog(h, {
            key: "discard-reconciliation-note",
            title: "Discard your note?",
            body: "The note you wrote will be lost and the difference stays open.",
            confirm: "Discard",
            onCancel: ReconciliationPageMessage.CancelledDiscard(),
            onConfirm: ReconciliationPageMessage.ConfirmedDiscard(),
            onSettled: ReconciliationPageMessage.SettledSheet()
          })
        : undefined
    )
  }
})

export const ReconciliationPage = ReconciliationPageNoDeps.pipe(
  Component.provide([
    ListReconciliationRuns.layer,
    PageReconciliationMismatches.layer,
    GetReconciliationMismatchCounts.layer,
    ListConnectors.layer,
    StartReconciliation.layer,
    ResolveReconciliationMismatch.layer
  ])
)
