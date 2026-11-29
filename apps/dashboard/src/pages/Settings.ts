import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { KeyValue, PageHead, Sheet } from "#components/Sheet"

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
      hint: "The session this tab holds, the data it reads, and how to leave it."
    }),
    Sheet(h, {
      title: "Session",
      hint: "The console keeps the secret key in this tab only. Closing the tab signs out.",
      children: [
        KeyValue(h, [
          ["Merchant", options.merchant],
          ["Mode", options.mode === "live" ? "Live keys" : "Test keys"],
          ["Data source", options.dataSource],
          ["Storage", "sessionStorage · this browser tab"]
        ]),
        options.demo
          ? h.p.class("notice").attr("role", "status").children(
              "This session reads demo data. Remove ?mock=1 to sign in with a merchant secret key."
            )
          : undefined
      ]
    }),
    Sheet(h, {
      title: "Sign out",
      hint: "Signing out drops the key from this tab and returns to the sign-in screen.",
      children: h.div.class("form-row").children(options.actions)
    })
  )
