import type { Html } from "@effect/ui/html"
import { Badge, Facts, Icon, Section } from "@zepay/ui"

export const SettingsView = <M>(
  h: Html.H<M>,
  options: {
    readonly merchant: string
    readonly mode: "test" | "live"
    readonly demo: boolean
    readonly dataSource: string
  }
) =>
  h.div.class("page").children(
    Section(h, {
      title: "Session",
      subtitle: "Only kept in this tab",
      children: h.div.class("settings-session").children(
        Facts(h, [
          ["Merchant", options.merchant],
          ["Mode", Badge(h, options.mode === "live" ? "Live keys" : "Test keys", options.mode === "live" ? "ok" : "accent")],
          ["Data", options.dataSource]
        ]),
        options.demo
          ? h.p.class("ds-inline-meta").children("Sample data. Sign out to use your own key.")
          : undefined
      )
    }),
    Section(h, {
      title: "Console",
      children: h.div.class("settings-actions").children(
        h.a.class("settings-row").attr("href", "/design-system").children(
          h.span.class("settings-row-copy").children(
            h.span.class("settings-row-label").children("Design system"),
            h.span.class("settings-row-hint").children("Every control in every state")
          ),
          Icon(h, { name: "arrowRight", size: 16 })
        )
      )
    })
  )
