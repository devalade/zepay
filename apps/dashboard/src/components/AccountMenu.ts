import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Popover } from "@effect/ui-kit"
import { Schema } from "effect"
import { Badge, Icon, IdChip } from "@zepay/ui"
import type { IconName } from "@zepay/ui"

export const AccountMenuEvents = UiSchema.TaggedEnum({
  RequestedSignOut: {}
})

export type AccountMenuEvents = typeof AccountMenuEvents.Type

const AccountMenuMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Settled: {},
  ClickedSignOut: {}
})

const initialsOf = (name: string): string => {
  const words = name
    .split(/\s+/u)
    .map((word) => word.replaceAll(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word.length > 1 && word.toLowerCase() !== "of" && word.toLowerCase() !== "and")
  const first = words[0]?.[0] ?? "Z"
  const second = words[1]?.[0] ?? ""
  return `${first}${second}`.toUpperCase()
}

const flagOf = (country: string): string =>
  country
    .toUpperCase()
    .replaceAll(/[A-Z]/gu, (letter) => String.fromCodePoint(127_397 + letter.charCodeAt(0)))

const countryName = (country: string): string =>
  new Intl.DisplayNames(["en"], { type: "region" }).of(country.toUpperCase()) ?? country

const AccountLink = <M>(
  h: Html.H<M>,
  options: { readonly href: string; readonly icon: IconName; readonly label: string }
) =>
  h.a.class("account-action").attr("href", options.href).children(
    Icon(h, { name: options.icon, size: 16 }),
    options.label
  )

const AccountButton = <M>(
  h: Html.H<M>,
  options: { readonly icon: IconName; readonly label: string; readonly message: M }
) =>
  h.button
    .class("account-action", "is-danger")
    .attr("type", "button")
    .on("click", options.message)
    .children(Icon(h, { name: options.icon, size: 16 }), options.label)

export const AccountMenuNoDeps = Html.component({
  name: "AccountMenu",
  props: Schema.Struct({
    merchant: Schema.String,
    merchantId: Schema.String,
    country: Schema.String,
    mode: Schema.Literals(["test", "live"]),
    demo: Schema.Boolean,
    keyHint: Schema.String
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: AccountMenuMessage,
  events: AccountMenuEvents
}).make({
  init: () => ({ open: false }),
  update: ($, message) =>
    AccountMenuMessage.match(message, {
      RequestedOpen: () => $.evolve({ open: true }),
      RequestedClose: () => $.evolve({ open: false }),
      Settled: () => $.model,
      ClickedSignOut: () => $.emit(AccountMenuEvents.RequestedSignOut())
    }),
  view: (h, model) => {
    const modeLabel = h.props.demo ? "Demo data" : h.props.mode === "live" ? "Live" : "Test"
    return Popover(h, {
      props: {
        open: model.open,
        side: "top",
        align: "start",
        sideOffset: 8,
        positionMethod: "fixed"
      },
      onEmit: {
        RequestedOpen: () => AccountMenuMessage.RequestedOpen(),
        RequestedClose: () => AccountMenuMessage.RequestedClose(),
        Settled: () => AccountMenuMessage.Settled()
      },
      view: (popover) =>
        h.div.children(
          popover
            .trigger({ element: h.button })
            .class("sidebar-account")
            .attr("type", "button")
            .children(
              h.span.class("avatar").attr("aria-hidden", "true").children(initialsOf(h.props.merchant)),
              h.span.class("sidebar-account-copy").children(
                h.span.class("sidebar-account-name").children(h.props.merchant),
                h.span
                  .class("sidebar-account-meta", h.props.mode === "live" && !h.props.demo && "live")
                  .children(h.span.class("dot").attr("aria-hidden", "true"), modeLabel)
              ),
              h.span.class("sidebar-account-chevron").children(Icon(h, { name: "chevronDown", size: 16 }))
            ),
          popover.portal(h.dialog)?.children(
            popover.positioner(h.div.class("account-positioner")).children(
              popover.popup(h.div.class("account-popup")).children(
                h.div.class("account-head").children(
                  h.span.class("account-avatar").attr("aria-hidden", "true").children(initialsOf(h.props.merchant)),
                  h.div.class("account-identity").children(
                    h.span.class("account-name").children(h.props.merchant),
                    h.div.class("account-facts").children(
                      h.span.children(`${flagOf(h.props.country)} ${countryName(h.props.country)}`),
                      Badge(h, modeLabel, h.props.mode === "live" && !h.props.demo ? "ok" : "accent")
                    )
                  )
                ),
                h.div.class("account-details").children(
                  h.span.class("account-key").children(
                    Icon(h, { name: "lock", size: 16 }),
                    h.props.demo ? "Sample data" : h.props.keyHint
                  ),
                  h.span.class("ds-inline-meta").children("Only kept in this tab."),
                  IdChip(h, {
                    key: "account-merchant",
                    props: { value: h.props.merchantId, href: "" }
                  })
                ),
                h.div.class("account-actions").children(
                  AccountLink(h, { href: "/keys", icon: "keys", label: "API keys" }),
                  AccountLink(h, { href: "/settings", icon: "settings", label: "Settings" }),
                  AccountLink(h, { href: "/design-system", icon: "settingsSliders", label: "Design system" }),
                  AccountLink(h, { href: "/errors", icon: "errors", label: "Error codes" }),
                  AccountButton(h, {
                    icon: "logout",
                    label: "Sign out",
                    message: AccountMenuMessage.ClickedSignOut()
                  })
                )
              )
            )
          )
        )
    })
  }
})

export const AccountMenu = AccountMenuNoDeps
