import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PageHead, Sheet } from "#components/Sheet"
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
        hint: "The API's closed error taxonomy. Each row is the copy the console renders when that error comes back."
      }),
      h.div.class("filters").attr("aria-label", "Error filters").children(
        h.label.class("filter").children(
          h.span.children("Kind"),
          h.select
            .attr("aria-label", "Error kind filter")
            .value(model.kind)
            .on("change", ({ value }) =>
              ErrorsPageMessage.PickedErrorKind({ kind: value === "connector" ? "connector" : value === "payment" ? "payment" : "all" })
            )
            .children(
              h.option.attr("value", "all").children("Every class"),
              h.option.attr("value", "connector").children("Connector"),
              h.option.attr("value", "payment").children("Payment")
            )
        ),
        h.label.class("filter").children(
          h.span.children("Search"),
          h.input
            .attr("aria-label", "Search errors")
            .attr("type", "search")
            .value(model.query)
            .on("input", ({ value }) => ErrorsPageMessage.UpdatedErrorQuery({ value }))
        )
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
          return Sheet(h, {
            title: `${formatCount(rows.length)} of ${formatCount(taxonomy.errors.length)} errors`,
            hint: "Tag, public code, HTTP status, retryability, and the console's own copy.",
            children:
              rows.length === 0
                ? EmptyBlock(h, "No error matches", "Clear the search or pick every class.")
                : h.table.class("table table-records").children(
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
                          h.td.attr("data-label", "Tag").children(h.code.children(entry.tag)),
                          h.td.attr("data-label", "Code").children(entry.code),
                          h.td.class("num").attr("data-label", "HTTP").children(String(entry.httpStatus)),
                          h.td.attr("data-label", "Retryable").children(entry.retryable ? "yes" : "no"),
                          h.td.attr("data-label", "The console says").children(
                            isApiErrorTag(entry.tag)
                              ? `${apiFailureCopy[entry.tag].title}. ${apiFailureCopy[entry.tag].action}`
                              : "Not a tag the console models."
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
