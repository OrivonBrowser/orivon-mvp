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
  /** True when main found the copy cannot be used now. */
  readonly unusable?: boolean
}

/** How the store of the shared copies stands, as main sends it. A copy of `LibrariesStatus` in `src/main/libraries/library-rows.ts`; a change to one is made in both. */
export interface LibrariesStatus {
  readonly blocked: boolean
  /** Why no new copy is kept, when none is: `count` it holds as many as it keeps; `size` its list is nearly as large as this version reads. */
  readonly full: 'count' | 'size' | null
  /** The copies in the folder that the list does not show. */
  readonly unlisted: { readonly count: number, readonly bytes: number }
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

/** What a row says of a copy that cannot be used, so that the person can tell which copy is wrong. */
export const UNUSABLE_WORDS = 'This copy is damaged or missing, so no Web3site uses it. A kept Web3site that loads this library with a good copy of its own puts it back; you can also remove it.'

/** What the Libraries list says before its rows: what a copy is, and what removing one does to the Web3sites that use it. */
export const LIBRARIES_BLURB = 'Libraries are code that Web3sites share, such as a hash or a database engine. Each is kept once, by its hash. ' +
  'A Web3site you keep offline shares its file with it, so removing a copy takes nothing from that site; the space is freed once no kept site holds the file. ' +
  'The copy is kept again the next time a kept site loads. A site that is not kept downloads the library again.'

/** The label of a copy's Remove: the second press says what the press leaves to the sites that use it. */
export const removeLibraryWords = (armed: boolean): string => armed ? 'Press again: a kept site keeps its file' : 'Remove'

/** What the list says in place of `Nothing here yet`, or above its rows, when the store cannot do its work; undefined when it can. */
export function librariesNotice (status: LibrariesStatus | undefined): { readonly title: string, readonly text: string } | undefined {
  if (status?.blocked === true) {
    return {
      title: 'The list of libraries cannot be read',
      text: 'This version of Orivon cannot read the file that lists the shared libraries (index.json, in the libraries folder of the profile), so it leaves that file and the copies beside it as they are and keeps no new library. ' +
        'Web3sites still run, each from its own file. To use the libraries again, close Orivon and mend that file or move it out of the folder: the copies stay either way. A report sent from orivon://report includes this.'
    }
  }
  if (status?.full === 'count') {
    return {
      title: 'The libraries are full',
      text: 'The store holds as many libraries as it keeps, so no new library is kept until one is removed from the list below. Web3sites still run, each from its own file. A report sent from orivon://report includes this.'
    }
  }
  if (status?.full === 'size') {
    return {
      title: 'The list of libraries is full',
      text: 'The file that lists the libraries is nearly as large as this version of Orivon reads, so no new library is kept. Removing a library below frees little of it, and nothing in this window empties the rest. ' +
        'To make room, close Orivon, move index.json out of the libraries folder of the profile and start it again: the copies stay, and are then listed here as not in the list, where they can be removed. Web3sites still run, each from its own file. A report sent from orivon://report includes this.'
    }
  }
  return undefined
}

/** What the list says of the copies in the folder that it does not show: their count and size, and what removing them does. Undefined when there are none, or the list cannot be read. */
export function unlistedWords (status: LibrariesStatus | undefined): { readonly title: string, readonly text: string, readonly button: (armed: boolean) => string } | undefined {
  if (status === undefined || status.blocked || status.unlisted.count === 0) return undefined
  const { count, bytes } = status.unlisted
  return {
    title: count === 1 ? 'One copy is in the folder and not in the list' : `${String(count)} copies are in the folder and not in the list`,
    text: `${count === 1 ? 'It takes' : 'They take'} ${sizeWords(bytes)}. Orivon left ${count === 1 ? 'it' : 'them'} because it could not be sure that nothing needs ${count === 1 ? 'it' : 'them'}, or took ${count === 1 ? 'it' : 'them'} in from a folder that had no list. ` +
      `Removing ${count === 1 ? 'it' : 'them'} frees the space and cannot be undone: a Web3site that used ${count === 1 ? 'it' : 'one'} keeps its own file or downloads the library again.`,
    button: (armed) => armed ? `Press again to remove ${count === 1 ? 'it' : String(count)}` : count === 1 ? 'Remove it' : `Remove all ${String(count)}`
  }
}

/** What the page says once Remove all is answered: how many copies went and how many stayed, or why none did. `answer` is main's reply to `removeUnlistedLibraries`. */
export function removedUnlistedWords (answer: { readonly ok: boolean, readonly removed?: number, readonly failed?: number, readonly reason?: string }): string {
  if (!answer.ok) {
    if (answer.reason === 'wrong-state') return 'The list of libraries cannot be read, so nothing was removed.'
    if (answer.reason === 'not-saved') return 'Nothing was removed: the list could not be saved without these copies.'
    if (answer.reason === 'private-session') return 'Nothing is removed in a private window.'
    return 'Nothing was removed.'
  }
  const { removed = 0, failed = 0 } = answer
  if (failed === 0) return removed === 0 ? 'No copy was left to remove.' : `Removed ${String(removed)} ${removed === 1 ? 'copy' : 'copies'} that the list did not show.`
  const retry = `check that no other program is using ${failed === 1 ? 'it' : 'them'}, then press the button again.`
  if (removed === 0) return failed === 1 ? `The copy could not be removed: ${retry}` : `None of the ${String(failed)} copies could be removed: ${retry}`
  return `Removed ${String(removed)} of ${String(removed + failed)} copies. ${String(failed)} could not be removed: ${retry}`
}

/** Whether the list says `Nothing here yet`: no copy is listed, none lies in the folder unlisted, and the store can do its work. */
export const isEmptyStore = (rows: readonly LibraryRow[], status: LibrariesStatus | undefined): boolean =>
  rows.length === 0 && librariesNotice(status) === undefined && unlistedWords(status) === undefined
