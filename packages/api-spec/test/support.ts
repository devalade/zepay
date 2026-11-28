import { HttpApi } from "effect/http-api"
import type { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { ZepayApi } from "@zepay/api-spec"

export interface DeclaredEndpoint {
  readonly group: string
  readonly endpoint: HttpApiEndpoint.Top
  readonly errorStatuses: ReadonlyArray<number>
  readonly successStatuses: ReadonlyArray<number>
}

export const declaredEndpoints = (): ReadonlyArray<DeclaredEndpoint> => {
  const declared: Array<DeclaredEndpoint> = []
  HttpApi.reflect(ZepayApi, {
    onGroup: () => {},
    onEndpoint: ({ group, endpoint, errors, successes }) => {
      declared.push({
        group: group.identifier,
        endpoint,
        errorStatuses: [...errors.keys()],
        successStatuses: [...successes.keys()]
      })
    }
  })
  return declared
}

export const routeOf = (endpoint: HttpApiEndpoint.Top): string => `${endpoint.method} ${endpoint.path}`

export const toOpenApiPath = (path: string): string => path.replaceAll(/:([A-Za-z]+)/g, "{$1}")

export const operationFor = (
  doc: OpenApi.OpenAPISpec,
  path: string,
  method: string
): OpenApi.OpenAPISpecOperation | undefined => {
  const item = doc.paths[path]
  if (item === undefined) {
    return undefined
  }
  switch (method) {
    case "GET":
      return item.get
    case "POST":
      return item.post
    case "PUT":
      return item.put
    case "PATCH":
      return item.patch
    case "DELETE":
      return item.delete
    default:
      return undefined
  }
}

export const statusOfErrorCase = (doc: OpenApi.OpenAPISpec, identifier: string): number | undefined => {
  const needle = `#/components/schemas/${identifier}`
  for (const item of Object.values(doc.paths)) {
    for (const operation of [item.get, item.post, item.put, item.patch, item.delete]) {
      if (operation === undefined) {
        continue
      }
      for (const [status, response] of Object.entries(operation.responses)) {
        if (JSON.stringify(response).includes(needle)) {
          return Number(status)
        }
      }
    }
  }
  return undefined
}
