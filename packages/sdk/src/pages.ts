export interface PageQuery {
  /** How many to read at a time, 100 at most. */
  readonly limit?: number | undefined
  /** `nextCursor` of the page before. */
  readonly cursor?: string | undefined
}

export interface Page<Item> {
  readonly data: ReadonlyArray<Item>
  readonly hasMore: boolean
  readonly nextCursor: string | undefined
}

/** `await` it for one page, or `for await` it for every record. */
export type List<Item> = Promise<Page<Item>> & AsyncIterable<Item>

export const listOf = <Item>(
  cursor: string | undefined,
  read: (cursor: string | undefined) => Promise<Page<Item>>
): List<Item> => {
  const first = read(cursor)
  return Object.assign(first, {
    async *[Symbol.asyncIterator]() {
      let page = await first
      yield* page.data
      while (page.nextCursor !== undefined) {
        page = await read(page.nextCursor)
        yield* page.data
      }
    }
  })
}
