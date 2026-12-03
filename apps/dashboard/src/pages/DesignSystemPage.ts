import { Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import {
  Amount,
  Badge,
  BarList,
  Button,
  Checkbox,
  ComboboxField,
  DateField,
  DateRangePicker,
  Dialog,
  Drawer,
  EmptyState,
  Facts,
  FileDrop,
  Icon,
  IconButton,
  IdChip,
  KeyValue,
  Metrics,
  MethodIcon,
  MoneyField,
  Notice,
  NumberField,
  RelativeTime,
  Section,
  SecretField,
  Segmented,
  SelectField,
  Skeleton,
  StatusPill,
  Switch,
  Tabs,
  TextField,
  Toast,
  Tooltip
} from "@zepay/ui"
import { DateTime } from "effect"
import { Button as FluidButton } from "@zepay/ui/fluid/components/button"

export const DesignSystemMessage = UiSchema.TaggedEnum({
  UpdatedDemoText: { value: Schema.String },
  UpdatedDemoMoney: { value: Schema.String },
  UpdatedDemoSecret: { value: Schema.String },
  UpdatedDemoNumber: { value: Schema.String },
  UpdatedDemoSearch: { value: Schema.String },
  PickedDemoStatus: { value: Schema.String },
  PickedDemoProvider: { value: Schema.String },
  PickedDemoRange: { from: Schema.String, to: Schema.String },
  PickedDemoDate: { date: Schema.String },
  PickedDemoTab: { tab: Schema.Literals(["events", "ledger"]) },
  PickedDemoSegment: { value: Schema.Literals(["card", "mobile", "bank"]) },
  ToggledDemoCheckbox: { checked: Schema.Boolean },
  ToggledDemoSwitch: { checked: Schema.Boolean },
  OpenedDemoSheet: {},
  ClosedDemoSheet: {},
  SettledDemoSheet: {},
  PickedDemoFiles: { names: Schema.String },
  ClickedFluidButton: {}
})

const statusItems = [
  { value: "succeeded", label: "Succeeded" },
  { value: "failed", label: "Failed" },
  { value: "canceled", label: "Canceled" }
] as const

const providerItems = [
  { value: "stripe_main", label: "Stripe · Main account" },
  { value: "adyen_eu", label: "Adyen · Europe" },
  { value: "paystack_ng", label: "Paystack · Nigeria" }
] as const

export const DesignSystemPageNoDeps = Html.component({
  name: "DesignSystemPage",
  model: Schema.Struct({
    text: Schema.String,
    money: Schema.String,
    secret: Schema.String,
    count: Schema.String,
    search: Schema.String,
    status: Schema.String,
    provider: Schema.String,
    from: Schema.String,
    to: Schema.String,
    date: Schema.String,
    tab: Schema.Literals(["events", "ledger"]),
    segment: Schema.Literals(["card", "mobile", "bank"]),
    checked: Schema.Boolean,
    notified: Schema.Boolean,
    sheet: Schema.Boolean,
    files: Schema.String,
    fluidClicks: Schema.Number
  }),
  message: DesignSystemMessage
}).make({
  init: () => ({
    text: "Zepay Merchant Ltd",
    money: "1250.00",
    secret: "sk_test_••••••••",
    count: "70",
    search: "",
    status: "succeeded",
    provider: "stripe_main",
    from: "2026-11-01",
    to: "2026-11-26",
    date: "2026-11-26",
    tab: "events" as const,
    segment: "card" as const,
    checked: true,
    notified: false,
    sheet: false,
    files: "",
    fluidClicks: 0
  }),
  update: ($, message) =>
    DesignSystemMessage.match(message, {
      UpdatedDemoText: ({ value }) => $.evolve({ text: value }),
      UpdatedDemoMoney: ({ value }) => $.evolve({ money: value }),
      UpdatedDemoSecret: ({ value }) => $.evolve({ secret: value }),
      UpdatedDemoNumber: ({ value }) => $.evolve({ count: value }),
      UpdatedDemoSearch: ({ value }) => $.evolve({ search: value }),
      PickedDemoStatus: ({ value }) => $.evolve({ status: value }),
      PickedDemoProvider: ({ value }) => $.evolve({ provider: value }),
      PickedDemoRange: ({ from, to }) => $.evolve({ from, to }),
      PickedDemoDate: ({ date }) => $.evolve({ date }),
      PickedDemoTab: ({ tab }) => $.evolve({ tab }),
      PickedDemoSegment: ({ value }) => $.evolve({ segment: value }),
      ToggledDemoCheckbox: ({ checked }) => $.evolve({ checked }),
      ToggledDemoSwitch: ({ checked }) => $.evolve({ notified: checked }),
      OpenedDemoSheet: () => $.evolve({ sheet: true }),
      ClosedDemoSheet: () => $.evolve({ sheet: false }),
      SettledDemoSheet: () => $.model,
      PickedDemoFiles: ({ names }) => $.evolve({ files: names }),
      ClickedFluidButton: () => $.evolve({ fluidClicks: (clicks) => clicks + 1 })
    }),
  head: () => [Head.title("Design system")],
  view: (h, model) =>
    h.div.class("page").children(
      h.div.class("ds-toolbar").children(
        h.span.class("ds-inline-meta").children("Every control, every state."),
        h.span.class("ds-toolbar-spacer"),
        h.a.class("ds-btn ds-btn-sm").attr("href", "/").children(
          Icon(h, { name: "overview", size: 16 }),
          "Back to overview"
        )
      ),
      h.div.class("ds-grid-2").children(
        Section(h, {
          title: "Buttons",
          subtitle: "Default, hover, active, disabled, loading",
          children: h.div.class("ds-demo-stack").children(
            h.div.class("ds-demo-row").children(
              Button(h, { label: "Primary", variant: "primary", icon: "plus" }),
              Button(h, { label: "Secondary" }),
              Button(h, { label: "Soft", variant: "soft" }),
              Button(h, { label: "Ghost", variant: "ghost" }),
              Button(h, { label: "Danger", variant: "danger", icon: "trash" })
            ),
            h.div.class("ds-demo-row").children(
              Button(h, { label: "Compact", size: "sm", icon: "filter" }),
              Button(h, { label: "Saving", variant: "primary", loading: true }),
              Button(h, { label: "Disabled", disabled: true }),
              IconButton(h, { icon: "copy", label: "Copy" }),
              IconButton(h, { icon: "trash", label: "Delete", variant: "danger" })
            )
          )
        }),
        Section(h, {
          title: "Fluid Functionalism",
          subtitle: "Effect UI components with Phosphor icons and the Zepay accent",
          children: h.div.class("ds-demo-row").children(
            FluidButton(h, {
              children: `Fluid primary · ${String(model.fluidClicks)}`,
              radius: "rounded",
              leadingIcon: Icon(h, { name: "spark", size: 16 }),
              onPress: DesignSystemMessage.ClickedFluidButton()
            }),
            FluidButton(h, {
              children: "Fluid secondary",
              variant: "secondary",
              size: "compact",
              radius: "rounded"
            })
          )
        }),
        Section(h, {
          title: "Badges and status",
          subtitle: "One pill per outcome",
          children: h.div.class("ds-demo-stack").children(
            h.div.class("ds-demo-row").children(
              Badge(h, "Succeeded", "ok"),
              Badge(h, "Pending", "warn"),
              Badge(h, "Declined", "danger"),
              Badge(h, "Canceled", "neutral"),
              Badge(h, "Live key", "accent"),
              StatusPill(h, "captured", "ok")
            ),
            h.div.class("ds-demo-row").children(
              Tooltip(h, {
                label: "Shown on hover and keyboard focus",
                children: h.span.class("ds-badge ds-badge-neutral").children("Hover me")
              }),
              Amount(h, { code: "NGN", value: "1,250.00" }),
              h.span.class("ds-inline-meta").children("Relative time"),
              RelativeTime(h, DateTime.makeUnsafe("2026-11-26T10:00:00Z"))
            ),
            h.div.class("ds-demo-row").children(
              IdChip(h, { key: "pay", props: { value: "pay_01J00000000000000000000001", href: "" } }),
              IdChip(h, { key: "key", props: { value: "key_01J9ZZZZZZZZZZZZZZZZZZZZZZ", href: "" } })
            )
          )
        })
      ),
      Section(h, {
        title: "Text fields",
        subtitle: "36px, label gap 6px, error gap 6px",
        children: h.div.class("ds-grid-3").children(
          TextField(h, {
            name: "demo-name",
            label: "Merchant name",
            value: model.text,
            hint: "As it appears on receipts.",
            onInput: (value) => DesignSystemMessage.UpdatedDemoText({ value })
          }),
          TextField(h, {
            name: "demo-name-error",
            label: "Rule id",
            value: "",
            invalid: "Use lowercase letters, digits and underscores.",
            onInput: (value) => DesignSystemMessage.UpdatedDemoText({ value })
          }),
          TextField(h, {
            name: "demo-name-disabled",
            label: "Publishable key",
            value: "pk_test_9f8e7d",
            disabled: true,
            onInput: (value) => DesignSystemMessage.UpdatedDemoText({ value })
          }),
          TextField(h, {
            name: "demo-search",
            label: "Search payments",
            value: model.search,
            placeholder: "pay_, email or amount",
            icon: "search",
            onInput: (value) => DesignSystemMessage.UpdatedDemoSearch({ value }),
            onClear: () => DesignSystemMessage.UpdatedDemoSearch({ value: "" })
          }),
          MoneyField(h, {
            name: "demo-money",
            label: "Amount",
            currency: "NGN",
            value: model.money,
            hint: "",
            onInput: (value) => DesignSystemMessage.UpdatedDemoMoney({ value })
          }),
          SecretField(h, {
            key: "demo-secret",
            props: {
              name: "demo-secret",
              label: "Secret key",
              value: model.secret,
              hint: "Never leaves this tab.",
              invalid: "",
              placeholder: "sk_test_…",
              autoComplete: "off"
            },
            onEmit: ({ value }) => DesignSystemMessage.UpdatedDemoSecret({ value })
          }),
          NumberField(h, {
            key: "demo-count",
            props: {
              name: "demo-count",
              label: "Sample size",
              value: model.count,
              hint: "",
              min: 10,
              max: 10_000,
              step: 10,
              suffix: "payments"
            },
            onEmit: ({ value }) => DesignSystemMessage.UpdatedDemoNumber({ value })
          })
        )
      }),
      h.div.class("ds-grid-2").children(
        Section(h, {
          title: "Select and combobox",
          subtitle: "Keyboard, typeahead, check mark",
          children: h.div.class("ds-form").children(
            SelectField(h, {
              key: "demo-status",
              props: {
                name: "demo-status",
                label: "Status",
                value: model.status,
                placeholder: "Any status",
                hint: "",
                invalid: "",
                compact: false,
                disabled: false,
                hideLabel: false,
                items: [...statusItems]
              },
              onEmit: ({ value }) => DesignSystemMessage.PickedDemoStatus({ value })
            }),
            SelectField(h, {
              key: "demo-status-compact",
              props: {
                name: "demo-status-compact",
                label: "Compact select",
                value: "",
                placeholder: "Any currency",
                hint: "",
                invalid: "",
                compact: true,
                disabled: false,
                hideLabel: false,
                items: [
                  { value: "NGN", label: "NGN" },
                  { value: "USD", label: "USD" }
                ]
              },
              onEmit: ({ value }) => DesignSystemMessage.PickedDemoStatus({ value })
            }),
            ComboboxField(h, {
              key: "demo-provider",
              props: {
                name: "demo-provider",
                label: "Provider account",
                value: model.provider,
                placeholder: "Search provider accounts",
                hint: "",
                items: [...providerItems]
              },
              onEmit: ({ value }) => DesignSystemMessage.PickedDemoProvider({ value })
            })
          )
        }),
        Section(h, {
          title: "Dates",
          subtitle: "Calendar popover with presets",
          children: h.div.class("ds-form").children(
            DateRangePicker(h, {
              key: "demo-range",
              props: {
                label: "Created",
                from: model.from,
                to: model.to,
                hint: "",
                compact: false,
                hideLabel: false
              },
              onEmit: ({ from, to }) => DesignSystemMessage.PickedDemoRange({ from, to })
            }),
            DateField(h, {
              key: "demo-date",
              props: { label: "Settlement date", value: model.date, hint: "", hideLabel: false },
              onEmit: ({ date }) => DesignSystemMessage.PickedDemoDate({ date })
            })
          )
        })
      ),
      h.div.class("ds-grid-2").children(
        Section(h, {
          title: "Choice",
          subtitle: "Checkbox, switch, segmented control",
          children: h.div.class("ds-form").children(
            Checkbox(h, {
              key: "demo-check",
              props: { label: "Send a webhook on capture", checked: model.checked, name: "demo-check", disabled: false },
              onEmit: ({ checked }) => DesignSystemMessage.ToggledDemoCheckbox({ checked })
            }),
            Switch(h, {
              key: "demo-switch",
              props: { label: "Success-rate learning", checked: model.notified, name: "demo-switch" },
              onEmit: ({ checked }) => DesignSystemMessage.ToggledDemoSwitch({ checked })
            }),
            Segmented(h, {
              label: "Payment method",
              value: model.segment,
              segments: [
                { value: "card" as const, label: "Card", icon: "card" },
                { value: "mobile" as const, label: "Mobile money", icon: "mobile" },
                { value: "bank" as const, label: "Bank", icon: "bank" }
              ],
              onPick: (value) => DesignSystemMessage.PickedDemoSegment({ value })
            })
          )
        }),
        Section(h, {
          title: "Tabs and dialog",
          subtitle: "Selected tab carries the accent",
          children: h.div.children(
            Tabs(h, {
              label: "Payment detail",
              value: model.tab,
              items: [
                { value: "events" as const, label: "Event log", icon: "activity" },
                { value: "ledger" as const, label: "Money movement", icon: "receipt" }
              ],
              onPick: (tab) => DesignSystemMessage.PickedDemoTab({ tab })
            }),
            h.div.class("ds-tabpanel").children(
              model.tab === "events"
                ? h.p.class("ds-inline-meta").children("Twelve events recorded on this payment.")
                : h.p.class("ds-inline-meta").children("NGN 1,250.00 authorized, captured and settled.")
            ),
            h.div.class("ds-demo-row").children(
              Dialog(h, {
                key: "demo-dialog",
                props: {
                  title: "Disable this provider account?",
                  body: "Payments stop routing here until you enable it again.",
                  trigger: "Disable account",
                  confirm: "Disable"
                }
              }),
              Button(h, { label: "Open a sheet", size: "sm", icon: "image" }).on(
                "click",
                DesignSystemMessage.OpenedDemoSheet()
              )
            )
          )
        })
      ),
      Section(h, {
        title: "Pictures",
        subtitle: "Drop or choose a file",
        children: FileDrop(h, {
          name: "demo-pictures",
          label: "Add pictures",
          multiple: true,
          onFiles: (files) =>
            DesignSystemMessage.PickedDemoFiles({
              names: files.map((file) => file.name).join(", ")
            })
        })
      }),
      Section(h, {
        title: "Table",
        subtitle: "44px rows, sticky header, right-aligned amounts",
        flush: true,
        children: h.div.children(
          h.table.class("ds-table").children(
            h.thead.children(
              h.tr.children(
                h.th.children("Payment"),
                h.th.children("Provider"),
                h.th.children("Status"),
                h.th.class("num").children("Amount")
              )
            ),
            h.tbody.children(
              [
                { id: "pay_01J00000000000000000000001", label: "Order 1042", provider: "Stripe · Main", status: "Succeeded", tone: "ok" as const, amount: "420.00" },
                { id: "pay_01J00000000000000000000002", label: "Order 1043", provider: "Paystack · NG", status: "Declined", tone: "danger" as const, amount: "150.00" },
                { id: "pay_01J00000000000000000000003", label: "Order 1044", provider: "Adyen · EU", status: "Pending", tone: "warn" as const, amount: "980.50" }
              ].map((row) =>
                h.tr.key(row.id).children(
                  h.td.children(
                    h.div.class("ds-cell-main").children(
                      MethodIcon(h, { icon: "card", tone: row.tone }),
                      h.div.class("ds-cell-stack").children(
                        h.span.class("ds-cell-title").children(row.label),
                        h.span.class("ds-cell-meta").children(IdChip(h, { key: row.id, props: { value: row.id, href: "" } }))
                      )
                    )
                  ),
                  h.td.children(h.span.class("ds-inline-meta").children(row.provider)),
                  h.td.children(Badge(h, row.status, row.tone)),
                  h.td.class("num").children(Amount(h, { code: "USD", value: row.amount }))
                )
              )
            )
          ),
          h.div.class("ds-table-foot").children(
            h.span.children("3 of 128 payments"),
            Button(h, { label: "Next page", size: "sm" })
          )
        )
      }),
      h.div.class("ds-grid-2").children(
        Section(h, {
          title: "Bars and metrics",
          subtitle: "Share bars match the numbers",
          children: h.div.class("ds-form").children(
            BarList(h, {
              label: "Provider share",
              rows: [
                { key: "stripe", label: "Stripe · Main", value: "62.0%", share: 0.62, note: "auth 94.2%" },
                { key: "adyen", label: "Adyen · EU", value: "28.0%", share: 0.28, note: "auth 91.0%" },
                { key: "paystack", label: "Paystack · NG", value: "10.0%", share: 0.1, note: "auth 74.5%", tone: "low" }
              ]
            }),
            Metrics(h, [
              { label: "Projected auth", value: "92.4%", hint: "Simulated share × rate" },
              { label: "Attempts", value: "3", hint: "Per payment" }
            ])
          )
        }),
        Section(h, {
          title: "Empty, loading and notices",
          subtitle: "Dense, one line each",
          children: h.div.class("ds-form").children(
            EmptyState(h, {
              title: "No payments match",
              hint: "Widen the dates or clear the status filter.",
              action: Button(h, { label: "Reset filters", size: "sm" })
            }),
            h.div.class("ds-form").children(
              Skeleton(h, { width: "70%" }),
              Skeleton(h, { width: "45%" })
            ),
            Notice(h, { children: "Saved." }),
            Toast(h, "Copied id", { inline: true })
          )
        })
      ),
      Section(h, {
        title: "Detail grid",
        subtitle: "Aligned label and value, copyable ids",
        children: h.div.children(
          Facts(h, [
            ["Payment", IdChip(h, { key: "detail-pay", props: { value: "pay_01J00000000000000000000001", href: "" } })],
            ["Provider", "Stripe · Main account"],
            ["Created", RelativeTime(h, DateTime.makeUnsafe("2026-11-26T10:00:00Z"))],
            ["Capture mode", "automatic"]
          ]),
          h.div.class("ds-card-divider"),
          KeyValue(h, [
            ["Merchant", IdChip(h, { key: "detail-mer", props: { value: "mer_01J00000000000000000000009", href: "" } })],
            ["Trace", "trace_9f8e7d6c5b4a"]
          ])
        )
      }),
      Drawer(h, {
        key: "demo-sheet",
        open: model.sheet,
        title: "Product details",
        subtitle: "Over the list, beside it",
        onOpen: () => DesignSystemMessage.OpenedDemoSheet(),
        onClose: () => DesignSystemMessage.ClosedDemoSheet(),
        onSettled: () => DesignSystemMessage.SettledDemoSheet(),
        body: h.div.class("ds-form").children(
          TextField(h, {
            name: "demo-sheet-name",
            label: "Name",
            value: model.text,
            onInput: (value) => DesignSystemMessage.UpdatedDemoText({ value })
          }),
          h.p.class("ds-hint").children(
            "This sheet keeps its own scroll. The header and the footer stay put."
          )
        ),
        footer: h.div.class("ds-demo-row").children(
          Button(h, { label: "Cancel", variant: "ghost" }).on(
            "click",
            DesignSystemMessage.ClosedDemoSheet()
          ),
          Button(h, { label: "Save", variant: "primary" }).on(
            "click",
            DesignSystemMessage.ClosedDemoSheet()
          )
        )
      })
    )
})

export const DesignSystemPage = DesignSystemPageNoDeps
