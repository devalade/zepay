import { DatePicker as KitDatePicker, Popover, RangeCalendar } from "@effect/ui-kit"
import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { DateTime, Schema } from "effect"
import { Icon } from "./Icon.ts"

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
    const range =
      from === "" && to === ""
        ? null
        : { start: toUtc(from, today), end: toUtc(to, today) }

    return Popover(h, {
      props: { open: model.open, sideOffset: 6 },
      onEmit: {
        RequestedOpen: () => DateRangePickerMessage.RequestedOpenRange(),
        RequestedClose: () => DateRangePickerMessage.RequestedCloseRange(),
        Settled: () => DateRangePickerMessage.SettledRange()
      },
      view: (popover) =>
        h.div.class("ds-field", "ds-date-field").children(
          h.span.class(h.props.hideLabel ? "ds-sr" : "ds-label").children(h.props.label),
          popover
            .trigger({ element: h.button.class("ds-control", "ds-trigger") })
            .attr("aria-label", h.props.label)
            .attr("data-compact", h.props.compact ? "true" : undefined)
            .children(
              Icon(h, { name: "calendar", size: 16 }),
              h.span
                .class("ds-trigger-value")
                .attr("data-placeholder", text === undefined ? "true" : undefined)
                .children(text ?? "Any date"),
              h.span.class("ds-trigger-icon").children(Icon(h, { name: "chevronDown", size: 16 }))
            ),
          popover.portal(h.dialog)?.children(
            popover.positioner(h.div.class("ds-popover")).children(
              popover.popup(h.div.class("ds-popup", "ds-date-popup")).children(
                h.div.class("ds-calendar-presets").children(
                  datePresets.map((preset) =>
                    h.button
                      .key(preset)
                      .attr("type", "button")
                      .on("click", DateRangePickerMessage.PickedRangePreset({ preset }))
                      .children(presetLabels[preset])
                  )
                ),
                RangeCalendar(h, {
                  props: {
                    value: range,
                    month: model.month,
                    today,
                    locale: "en-GB"
                  },
                  onEmit: {
                    Picked: ({ start, end }) => DateRangePickerMessage.PickedRange({ start, end }),
                    RequestedMonth: ({ month }) => DateRangePickerMessage.RequestedRangeMonth({ month })
                  },
                  view: (calendar) =>
                    calendar.root(h.div.class("ds-calendar")).children(
                      h.div.class("ds-calendar-head").children(
                        calendar.previous(h.button.class("ds-btn ds-btn-ghost ds-btn-icon ds-btn-sm")).attr("aria-label", "Previous month").children(
                          Icon(h, { name: "arrowLeft", size: 16 })
                        ),
                        h.span.class("ds-calendar-title").children(calendar.months[0]?.title),
                        calendar.next(h.button.class("ds-btn ds-btn-ghost ds-btn-icon ds-btn-sm")).attr("aria-label", "Next month").children(
                          Icon(h, { name: "arrowRight", size: 16 })
                        )
                      ),
                      ...calendar.months.map((month) =>
                        month.grid(h.table.class("ds-calendar-grid")).children(
                          h.thead.children(
                            h.tr.children(
                              ...calendar.weekdays.map((day, index) =>
                                calendar.weekday({ element: h.th, index }).children(day.short)
                              )
                            )
                          ),
                          h.tbody.children(
                            ...month.weeks.map((week) =>
                              h.tr.children(
                                ...week.map((date) =>
                                  month.cell({ element: h.td, date }).children(
                                    month.day({ element: h.button.class("ds-calendar-day"), date }).children(
                                      String(DateTime.getPartUtc(date, "day"))
                                    )
                                  )
                                )
                              )
                            )
                          )
                        )
                      )
                    )
                }),
                h.div.class("ds-calendar-foot").children(
                  h.span.class("ds-inline-meta").children(
                    text === undefined ? "Pick a start and an end day." : text
                  ),
                  h.button
                    .class("ds-btn ds-btn-sm")
                    .attr("type", "button")
                    .on("click", DateRangePickerMessage.RequestedCloseRange())
                    .children("Done")
                )
              )
            )
          ),
          h.props.hint === ""
            ? undefined
            : h.span.class("ds-hint").children(h.props.hint)
        )
    })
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
  view: (h, model) =>
    KitDatePicker(h, {
      props: {
        value: h.props.value === "" ? null : toUtc(h.props.value, startOfToday()),
        open: model.open,
        month: model.month,
        today: startOfToday(),
        locale: "en-GB"
      },
      onEmit: {
        Picked: ({ date }) => DateFieldMessage.PickedDate({ date }),
        RequestedOpen: () => DateFieldMessage.RequestedOpenDate(),
        RequestedClose: () => DateFieldMessage.RequestedCloseDate(),
        RequestedMonth: ({ month }) => DateFieldMessage.RequestedDateMonth({ month })
      },
      view: (datePicker) =>
        h.div.class("ds-field").children(
          h.span.class(h.props.hideLabel ? "ds-sr" : "ds-label").children(h.props.label),
          h.div.class("ds-control").children(
            Icon(h, { name: "calendar", size: 16 }),
            datePicker
              .input(h.input.class("ds-input"))
              .attr("placeholder", "DD/MM/YYYY")
              .attr("aria-label", h.props.label),
            datePicker
              .trigger(h.button.class("ds-input-action"))
              .attr("aria-label", "Choose a date")
              .children(Icon(h, { name: "chevronDown", size: 16 }))
          ),
          datePicker.positioner(h.div.class("ds-popover")).children(
            datePicker.popup(h.div.class("ds-popup")).children(
              datePicker.root(h.div.class("ds-calendar")).children(
                datePicker.previous(h.button.class("ds-btn ds-btn-ghost ds-btn-icon ds-btn-sm")).attr("aria-label", "Previous month").children(
                  Icon(h, { name: "arrowLeft", size: 16 })
                ),
                ...datePicker.months.map((month) =>
                  h.div.children(
                    h.div.class("ds-calendar-head").children(
                      month.heading(h.span.class("ds-calendar-title")).children(month.title),
                      datePicker.next(h.button.class("ds-btn ds-btn-ghost ds-btn-icon ds-btn-sm")).attr("aria-label", "Next month").children(
                        Icon(h, { name: "arrowRight", size: 16 })
                      )
                    ),
                    month.grid(h.table.class("ds-calendar-grid")).children(
                      h.tbody.children(
                        ...month.weeks.map((week) =>
                          h.tr.children(
                            ...week.map((date) =>
                              month.cell({ element: h.td, date }).children(
                                month.day({ element: h.button.class("ds-calendar-day"), date }).children(
                                  String(DateTime.getPartUtc(date, "day"))
                                )
                              )
                            )
                          )
                        )
                      )
                    )
                  )
                )
              )
            )
          ),
          h.props.hint === "" ? undefined : h.span.class("ds-hint").children(h.props.hint)
        )
    })
})
