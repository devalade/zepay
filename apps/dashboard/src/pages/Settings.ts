import type { Html } from "@effect/ui/html"
import { Facts, Section } from "@zepay/ui"

export const SettingsView = <M>(
  h: Html.H<M>,
  options: {
    readonly merchant: string
    readonly demo: boolean
    readonly dataSource: string
  }
) =>
  h.div.class("page").children(
    Section(h, {
      title: "Session",
      children: h.div.class("settings-session").children(
        Facts(h, [
          ["Merchant", options.merchant],
          ["Data", options.dataSource]
        ]),
        options.demo
          ? h.p.class("ds-inline-meta").children("Sample data. Sign out to use your own key.")
          : undefined
      )
    })
  )
