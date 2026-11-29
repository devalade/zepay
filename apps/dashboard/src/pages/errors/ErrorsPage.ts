import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge, EmptyState, PageHead, Section, SelectField, TextField } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { formatCount } from "#domain/money"
import { GetTaxonomy } from "#queries/errors"
import { apiFailureCopy } from "#domain/failure"
import type { ApiErrorTag } from "@zepay/sdk"

const kinds = ["all", "connector", "payment"] as const

const Kind = Schema.Literals(kinds)

type Kind = typeof Kind.Type

export const ErrorsPageMessage = UiSchema.TaggedEnum({
  PickedErrorKind: { kind: Kind },
  UpdatedErrorQuery: { value: Schema.String }
})

const isApiErrorTag = (tag: string): tag is ApiErrorTag => Object.hasOwn(apiFailureCopy, tag)

export const ErrorsPageNoDeps = Html.component({
  name: "ErrorsPage",
  model: Schema.Struct({ kind: Kind, query: Schema.String }),
  message: ErrorsPageMessage,
  queries: {
    taxonomy: { query: GetTaxonomy, args: () => ({}) }
  }
}).make({
  init: () => ({ kind: "all", query: "" }),
  update: ($, message) =>
    ErrorsPageMessage.match(message, {
      PickedErrorKind: ({ kind }) => $.evolve({ kind }),
      UpdatedErrorQuery: ({ value }) => $.evolve({ query: value })
    }),
  head: () => [Head.title("Errors")],
  view: (h, model) =>
    h.div.class("page").children(
      PageHead(h, {
        title: "Errors",
        subtitle: "The API's closed error taxonomy, with the copy the console renders."
      }),
      h.div.class("ds-toolbar").attr("aria-label", "Error filters").children(
        SelectField(h, {
          key: "error-kind",
          props: {
            name: "error-kind",
            label: "Error class",
            value: model.kind,
            placeholder: "Every class",
            hint: "",
            invalid: "",
            compact: true,
            disabled: false,
            hideLabel: true,
            items: [
              { value: "all", label: "Every class" },
              { value: "connector", label: "Connector" },
              { value: "payment", label: "Payment" }
            ]
          },
          onEmit: ({ value }) =>
            ErrorsPageMessage.PickedErrorKind({ kind: value === "connector" ? "connector" : value === "payment" ? "payment" : "all" })
        }),
        TextField(h, {
          name: "error-search",
          label: "Search",
          value: model.query,
          placeholder: "Tag or code",
          icon: "search",
          size: "sm",
          hideLabel: true,
          onInput: (value) => ErrorsPageMessage.UpdatedErrorQuery({ value }),
          onClear: () => ErrorsPageMessage.UpdatedErrorQuery({ value: "" })
        })
      ),
      AsyncResult.matchWithError(h.queries.taxonomy, {
        onInitial: () => LoadingBlock(h, "Loading the taxonomy…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: taxonomy }) => {
          const needle = model.query.trim().toLowerCase()
          const rows = taxonomy.errors.filter((entry) => {
            if (model.kind !== "all" && entry.kind !== model.kind) {
              return false
            }
            return needle === "" || entry.tag.toLowerCase().includes(needle) || entry.code.includes(needle)
          })
          return Section(h, {
            title: `${formatCount(rows.length)} of ${formatCount(taxonomy.errors.length)} errors`,
            subtitle: "Tag, code, HTTP status and retryability",
            flush: true,
            children:
              rows.length === 0
                ? EmptyState(h, {
                    title: "No error matches",
                    hint: "Clear the search or pick every class.",
                    icon: "searchOff"
                  })
                : h.table.class("ds-table ds-table-sm").children(
                    h.thead.children(
                      h.tr.children(
                        h.th.children("Tag"),
                        h.th.children("Code"),
                        h.th.class("num").children("HTTP"),
                        h.th.children("Retryable"),
                        h.th.children("The console says")
                      )
                    ),
                    h.tbody.children(
                      rows.map((entry) =>
                        h.tr.key(entry.tag).attr("id", entry.code).children(
                          h.td.children(h.code.children(entry.tag)),
                          h.td.children(h.span.class("ds-inline-meta").children(entry.code)),
                          h.td.class("num").children(String(entry.httpStatus)),
                          h.td.children(
                            Badge(h, entry.retryable ? "yes" : "no", entry.retryable ? "ok" : "neutral")
                          ),
                          h.td.children(
                            h.span
                              .class("ds-inline-meta ds-clamp")
                              .attr(
                                "data-tip",
                                isApiErrorTag(entry.tag)
                                  ? `${apiFailureCopy[entry.tag].title}. ${apiFailureCopy[entry.tag].action}`
                                  : "Not a tag the console models."
                              )
                              .children(
                                isApiErrorTag(entry.tag)
                                  ? `${apiFailureCopy[entry.tag].title}. ${apiFailureCopy[entry.tag].action}`
                                  : "Not a tag the console models."
                              )
                          )
                        )
                      )
                    )
                  )
          })
        }
      })
    )
})

export const ErrorsPage = ErrorsPageNoDeps.pipe(Component.provide([GetTaxonomy.layer]))
