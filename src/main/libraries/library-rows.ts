// The Libraries list as the Integrations page is sent it, and what that page may do to the store: list the copies, say how the store stands, and remove
// one. A copy of `LibraryRow` is in `src/renderer/pages/integrations/library-words.ts`, because a page imports types, never
// values, from main: a change to one is made in both.
import type { SubsystemContext } from '../registry.js'
import { SQLITE_LIBRARY, SQLITE_LIBRARY_MARK } from './builtin-sqlite.js'
import type { LibraryRecord } from './library-store.js'

export interface LibraryRow {
  /** The name without its `lib.` prefix: `sqlite3`. */
  readonly name: string
  readonly version: string
  readonly sha256: string
  readonly bytes: number
  /** How many Web3sites use it. */
  readonly sites: number
  /** The bundled mark of the library this build ships, when this copy is that one by its hash; a library a site brought shows none. */
  readonly icon?: string
}

/** How the store stands, for the page to say instead of an empty list. A copy of `LibrariesStatus` is in `src/renderer/pages/integrations/library-words.ts`; a change to one is made in both. */
export interface LibrariesStatus {
  /** The list of the copies could not be read by this build: it is left as it is, and nothing is kept, listed or removed. */
  readonly blocked: boolean
  /** Why no new copy is kept, when none is: the store holds as many as it keeps (`count`), or its list is as large as this build reads (`size`). */
  readonly full: 'count' | 'size' | null
  /** The copies in the folder that the list does not show, and the space they take. */
  readonly unlisted: { readonly count: number, readonly bytes: number }
}

/** What the page is sent when there is no store. */
export const NO_LIBRARIES_STATUS: LibrariesStatus = { blocked: false, full: null, unlisted: { count: 0, bytes: 0 } }

export interface LibrariesFacts {
  readonly list: () => readonly LibraryRow[]
  readonly status: () => LibrariesStatus
  /** Removes the copy with this hash; false when none is held. */
  readonly remove: (sha256: string) => Promise<boolean>
  /** Removes every copy in the folder that the list does not show; how many went, or undefined when the list cannot be read and nothing is removed. */
  readonly removeUnlisted: () => Promise<number | undefined>
}

/** The mark belongs to the copy the build ships, found by its hash: a site can name any library `lib.sqlite3`. */
const markOfCopy = (record: LibraryRecord): string | undefined => record.sha256 === SQLITE_LIBRARY.sha256 ? SQLITE_LIBRARY_MARK : undefined

export const libraryRows = (records: readonly LibraryRecord[]): readonly LibraryRow[] =>
  records.map((record) => {
    const icon = markOfCopy(record)
    return { name: record.id.replace(/^lib\./, ''), version: record.version, sha256: record.sha256, bytes: record.bytes, sites: record.usedBy.length, ...(icon === undefined ? {} : { icon }) }
  })

/** What the page may do, read from the store at each call: it is published once the loader's start-up has begun, and a private session has none. */
export const librariesFacts = (ctx: Pick<SubsystemContext, 'libraries'>): { readonly libraries: LibrariesFacts } => ({
  libraries: {
    list: () => libraryRows(ctx.libraries?.list() ?? []),
    status: () => {
      const status = ctx.libraries?.status()
      return status === undefined ? NO_LIBRARIES_STATUS : { blocked: status.blocked, full: status.full, unlisted: status.unlisted }
    },
    remove: async (sha256) => await ctx.libraries?.remove(sha256) ?? false,
    removeUnlisted: async () => {
      const answer = await ctx.libraries?.removeUnlisted()
      return answer?.ok === true ? answer.removed : undefined
    }
  }
})
