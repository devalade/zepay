import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import type { Day, Selection } from "@zepay/ui/fluid/components/calendar"
import { DatePicker as FluidDatePicker, DatePickerEvents } from "@zepay/ui/fluid/components/date-picker"

import { DateTime, Option, Schema } from "effect"

export interface DateRangeValue {
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
}

export const datePresets = ["today", "7d", "30d", "this-month"] as const

export type DatePreset = (typeof datePresets)[number]

export const presetLabels: Record<DatePreset, string> = {
  today: "Today",
  "7d": "7d",
  "30d": "30d",
  "this-month": "This month"
}

const dayOf = (date: DateTime.Utc): DateTime.Utc => DateTime.makeUnsafe(`${DateTime.formatIso(date).slice(0, 10)}T00:00:00Z`)

export const startOfToday = (): DateTime.Utc => dayOf(DateTime.nowUnsafe())

export const presetRange = (
  preset: DatePreset,
  today: DateTime.Utc
): DateRangeValue => {
  const end = dayOf(today)
  switch (preset) {
    case "today":
      return { start: end, end }
    case "7d":
      return { start: DateTime.subtract(end, { days: 6 }), end }
    case "30d":
      return { start: DateTime.subtract(end, { days: 29 }), end }
    case "this-month":
      return { start: DateTime.makeUnsafe(`${DateTime.formatIso(end).slice(0, 7)}-01T00:00:00Z`), end }
  }
}

export const isoDay = (date: DateTime.Utc): string => DateTime.formatIso(date).slice(0, 10)

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export const shortDay = (iso: string): string => {
  const [date] = iso.split("T")
  const [year, month, day] = (date ?? "").split("-")
  return `${Number(day)} ${months[Number(month) - 1] ?? ""} ${year ?? ""}`
}

export const rangeText = (from: string, to: string): string | undefined => {
  if (from === "" && to === "") {
    return undefined
  }
  if (from === "") {
    return `Until ${shortDay(to)}`
  }
  if (to === "") {
    return `From ${shortDay(from)}`
  }
  return `${shortDay(from)} – ${shortDay(to)}`
}

const toUtc = (iso: string, fallback: DateTime.Utc): DateTime.Utc =>
  iso === "" ? fallback : DateTime.makeUnsafe(`${iso.slice(0, 10)}T00:00:00Z`)

const toDay = (date: DateTime.Utc): Day => ({
  year: DateTime.getPartUtc(date, "year"),
  month: DateTime.getPartUtc(date, "month"),
  day: DateTime.getPartUtc(date, "day")
})

const dayKey = (day: Day): string =>
  `${String(day.year).padStart(4, "0")}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`

const fromDay = (day: Day): DateTime.Utc => DateTime.makeUnsafe(`${dayKey(day)}T00:00:00Z`)

const noSelection = (): Selection => ({ _tag: "None" })

const singleSelection = (date: Day): Selection => ({ _tag: "Single", date })

const rangeSelection = (from?: Day, to?: Day): Selection => ({
  _tag: "Range",
  from: Option.fromUndefinedOr(from),
  to: Option.fromUndefinedOr(to)
})

const rangeValue = (from: string, to: string, today: DateTime.Utc): Selection =>
  from === "" && to === ""
    ? noSelection()
    : rangeSelection(
        from === "" ? undefined : toDay(toUtc(from, today)),
        to === "" ? undefined : toDay(toUtc(to, today))
      )

const fieldId = (label: string): string => `ds-date-${label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`

export const DateRangePickerMessage = UiSchema.TaggedEnum({
  RequestedOpenRange: {},
  RequestedCloseRange: {},
  PickedRange: { start: Schema.DateTimeUtc, end: Schema.DateTimeUtc },
  RequestedRangeMonth: { month: Schema.DateTimeUtc },
  PickedRangePreset: { preset: Schema.String },
  SettledRange: {}
})

export type DateRangePickerMessage = typeof DateRangePickerMessage.Type

export const DateRangePickerEvents = UiSchema.TaggedEnum({
  Picked: { from: Schema.String, to: Schema.String }
})

export type DateRangePickerEvents = typeof DateRangePickerEvents.Type

export const DateRangePicker = Html.component({
  name: "DateRangePicker",
  props: Schema.Struct({
    label: Schema.String,
    from: Schema.String,
    to: Schema.String,
    hint: Schema.String,
    compact: Schema.Boolean,
    hideLabel: Schema.Boolean
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    month: Schema.DateTimeUtc
  }),
  message: DateRangePickerMessage,
  events: DateRangePickerEvents
}).make({
  init: ({ props }) => {
    const today = startOfToday()
    return { open: false, month: dayOf(toUtc(props.from, today)) }
  },
  update: ($, message) =>
    DateRangePickerMessage.match(message, {
      RequestedOpenRange: () => $.evolve({ open: true }),
      RequestedCloseRange: () => $.evolve({ open: false }),
      PickedRange: ({ start, end }) =>
        $.evolve({ open: false }).emit(
          DateRangePickerEvents.Picked({ from: isoDay(start), to: isoDay(end) })
        ),
      RequestedRangeMonth: ({ month }) => $.evolve({ month }),
      PickedRangePreset: ({ preset }) => {
        const found = datePresets.find((candidate) => candidate === preset)
        if (found === undefined) {
          return $.model
        }
        const range = presetRange(found, startOfToday())
        return $.evolve({ open: false }).emit(
          DateRangePickerEvents.Picked({ from: isoDay(range.start), to: isoDay(range.end) })
        )
      },
      SettledRange: () => $.model
    }),
  view: (h, model) => {
    const today = startOfToday()
    const from = h.props.from
    const to = h.props.to
    const text = rangeText(from, to)
    return h.div.class("ds-field", "ds-date-field").children(
      h.span.class(h.props.hideLabel ? "ds-sr" : "ds-label").children(h.props.label),
      FluidDatePicker(h, {
        key: "range",
        props: {
          id: fieldId(h.props.label),
          today: toDay(today),
          mode: "range",
          value: rangeValue(from, to, today),
          open: model.open,
          locale: "en-GB",
          label: h.props.label,
          placeholder: text ?? "Any date",
          fitLabel: true,
          defaultOpen: model.open,
          size: "default",
          radius: "rounded",
          icons: "Phosphor"
        },
        onEmit: (event) =>
          Schema.is(DatePickerEvents)(event)
            ? DatePickerEvents.match(event, {
                OpenChanged: ({ open }) =>
                  open
                    ? DateRangePickerMessage.RequestedOpenRange()
                    : DateRangePickerMessage.RequestedCloseRange(),
                ValueChanged: ({ value }) =>
                  value._tag === "Range" && Option.isSome(value.from) && Option.isSome(value.to)
                    ? DateRangePickerMessage.PickedRange({
                        start: fromDay(value.from.value),
                        end: fromDay(value.to.value)
                      })
                    : DateRangePickerMessage.SettledRange(),
                TimeChanged: () => DateRangePickerMessage.SettledRange(),
                TimeRangeChanged: () => DateRangePickerMessage.SettledRange(),
                Cleared: () => DateRangePickerMessage.SettledRange()
              })
            : undefined
      }),
      model.open
        ? h.div.class("ds-calendar-presets").children(
            datePresets.map((preset) =>
              h.button
                .key(preset)
                .attr("type", "button")
                .on("click", DateRangePickerMessage.PickedRangePreset({ preset }))
                .children(presetLabels[preset])
            )
          )
        : undefined,
      h.props.hint === "" ? undefined : h.span.class("ds-hint").children(h.props.hint)
    )
  }
})

export const DateFieldMessage = UiSchema.TaggedEnum({
  RequestedOpenDate: {},
  RequestedCloseDate: {},
  PickedDate: { date: Schema.NullOr(Schema.DateTimeUtc) },
  RequestedDateMonth: { month: Schema.DateTimeUtc },
  SettledDate: {}
})

export type DateFieldMessage = typeof DateFieldMessage.Type

export const DateFieldEvents = UiSchema.TaggedEnum({ Picked: { date: Schema.String } })

export type DateFieldEvents = typeof DateFieldEvents.Type

export const DateField = Html.component({
  name: "DateField",
  props: Schema.Struct({ label: Schema.String, value: Schema.String, hint: Schema.String, hideLabel: Schema.Boolean }),
  model: Schema.Struct({ open: Schema.Boolean, month: Schema.DateTimeUtc }),
  message: DateFieldMessage,
  events: DateFieldEvents
}).make({
  init: () => {
    const today = startOfToday()
    return { open: false, month: today }
  },
  update: ($, message) =>
    DateFieldMessage.match(message, {
      RequestedOpenDate: () => $.evolve({ open: true }),
      RequestedCloseDate: () => $.evolve({ open: false }),
      PickedDate: ({ date }) =>
        $.evolve({ open: false }).emit(DateFieldEvents.Picked({ date: date === null ? "" : isoDay(date) })),
      RequestedDateMonth: ({ month }) => $.evolve({ month }),
      SettledDate: () => $.model
    }),
  view: (h) => {
    const today = startOfToday()
    return h.div.class("ds-field").children(
      h.span.class(h.props.hideLabel ? "ds-sr" : "ds-label").children(h.props.label),
      FluidDatePicker(h, {
        key: "date",
        props: {
          id: fieldId(h.props.label),
          today: toDay(today),
          mode: "single",
          value: h.props.value === "" ? noSelection() : singleSelection(toDay(toUtc(h.props.value, today))),
          locale: "en-GB",
          label: h.props.label,
          placeholder: "DD/MM/YYYY",
          fitLabel: true,
          typeable: true,
          size: "default",
          radius: "rounded",
          icons: "Phosphor"
        },
        onEmit: (event) =>
          Schema.is(DatePickerEvents)(event)
            ? DatePickerEvents.match(event, {
                OpenChanged: ({ open }) =>
                  open ? DateFieldMessage.RequestedOpenDate() : DateFieldMessage.RequestedCloseDate(),
                ValueChanged: ({ value }) =>
                  DateFieldMessage.PickedDate({
                    date: value._tag === "Single" ? fromDay(value.date) : null
                  }),
                TimeChanged: () => DateFieldMessage.SettledDate(),
                TimeRangeChanged: () => DateFieldMessage.SettledDate(),
                Cleared: () => DateFieldMessage.PickedDate({ date: null })
              })
            : undefined
      }),
      h.props.hint === "" ? undefined : h.span.class("ds-hint").children(h.props.hint)
    )
  }
})
