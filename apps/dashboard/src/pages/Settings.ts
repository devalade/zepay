import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Badge, Facts, PageHead, Section } from "@zepay/ui"

export const SettingsView = <M>(
  h: Html.H<M>,
  options: {
    readonly merchant: string
    readonly mode: "test" | "live"
    readonly demo: boolean
    readonly dataSource: string
    readonly actions: View.Input<M>
  }
) =>
  h.div.class("page").children(
    PageHead(h, {
      title: "Settings",
      subtitle: "The session this tab holds, the data it reads, and how to leave it."
    }),
    Section(h, {
      title: "Session",
      subtitle: "The secret key stays in this tab only",
      children: Facts(h, [
        ["Merchant", options.merchant],
        ["Mode", Badge(h, options.mode === "live" ? "Live keys" : "Test keys", options.mode === "live" ? "ok" : "accent")],
        ["Data source", options.dataSource],
        ["Storage", "sessionStorage · this browser tab"]
      ])
    }),
    options.demo
      ? Section(h, {
          title: "Demo data",
          subtitle: "Remove ?mock=1 to sign in",
          children: h.p.class("ds-inline-meta").children(
            "This session reads demo data. Remove ?mock=1 to sign in with a merchant secret key."
          )
        })
      : undefined,
    Section(h, {
      title: "Sign out",
      subtitle: "Drops the key from this tab",
      children: h.div.class("ds-form-actions").children(options.actions)
    }),
    Section(h, {
      title: "Design system",
      subtitle: "Every control in every state",
      children: h.a.class("ds-btn ds-btn-sm").attr("href", "/design-system").children("Open the design system")
    })
  )
