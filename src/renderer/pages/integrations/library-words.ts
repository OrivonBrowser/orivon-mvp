// The words the Libraries list puts around what main sends for each shared copy. A copy of `LibraryRow` in
// `src/main/libraries/library-rows.ts`, because a page imports types, never values, from main: a change to one is made in both.

export interface LibraryRow {
  /** The name without its `lib.` prefix: `sqlite3`. */
  readonly name: string
  readonly version: string
  readonly sha256: string
  readonly bytes: number
  /** How many Web3sites use it. */
  readonly sites: number
  /** The id of the bundled mark of the library this build ships (`pages/shared/service-icon.ts`); a library a site brought has none. */
  readonly icon?: string
}

/** `1.2 MB`: one decimal from a megabyte up, whole kilobytes below it. */
export function sizeWords (bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} kB`
  return `${bytes} B`
}

/** `used by 2 Web3sites · 1.2 MB · sha256:ab12..` */
export function libraryFacts (row: LibraryRow): string {
  const sites = row.sites === 1 ? 'used by 1 Web3site' : `used by ${row.sites} Web3sites`
  return `${sites} · ${sizeWords(row.bytes)} · sha256:${row.sha256.slice(0, 4)}..`
}

/** What the Libraries list says before its rows: what a copy is, and what removing one does to the Web3sites that use it. */
export const LIBRARIES_BLURB = 'Libraries are code that Web3sites share, such as a hash or a database engine. Each is kept once, by its hash. ' +
  'A Web3site you keep offline shares its file with it, so removing a copy takes nothing from that site; the space is freed once no kept site holds the file. ' +
  'The copy is kept again the next time a kept site loads. A site that is not kept downloads the library again.'

/** The label of a copy's Remove: the second press says what the press leaves to the sites that use it. */
export const removeLibraryWords = (armed: boolean): string => armed ? 'Press again: a kept site keeps its file' : 'Remove'
