// The rows a page is held to, and how the one that said its name is worded: the row of a name resolver or of a provider its reads went through as the person's registry holds it, the words for a row
// the browser no longer holds, and the words of a resolver a pin or an offered update records. The evidence of a name (`name-evidence.ts`) is made from them.
import type { ContentAddress } from '../../broker/policy/pin.js'
import { carriedResolverName } from '../../protocols/resolution/records.js'
import { rowNameOf } from '../../protocols/resolution/load-order.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import { UNREPLIED_ROW } from '../../protocols/verifier-host/protocol.js'

/** The row of the person's name resolvers that chose a page's record: its registry id and the name the person reads it under. */
export interface ResolverRow {
  readonly row: string
  readonly name: string
}

/** What the page's trust calls the reader a pin records when this browser no longer holds it as one that hashes every block. */
export const FORGOTTEN_READER = 'a reader this browser no longer holds'

/** What the page's trust calls a row the verifier named and main no longer holds. */
export const FORGOTTEN_RESOLVER = 'a name resolver this browser no longer holds'

/** What the page's trust calls the row of a mount main could not tie to a reply (`UNREPLIED_ROW`). */
export const UNCHECKED_RESOLVER = 'a name resolver this browser cannot check'

/** The row a handle stands for, as the registry holds it now; undefined for a handle no row of the list has. */
export type ResolverRowOf = (handle: string) => ResolverRow | undefined

/** What the page's trust calls a provider the verifier named and main no longer holds. */
export const FORGOTTEN_NODE = 'a provider this browser no longer holds'

/** The registry row of the provider a handle of a resolver's reply stands for, with the name the person reads it by; undefined for a handle no provider main holds now stands for. */
export type NodeRowOf = (handle: string) => ResolverRow | undefined

/** The rows of the providers the handles name, once each; a handle main does not hold is a row nobody has rated (`DESIGN.md`). */
export function nodeRowsOf (handles: readonly string[], nodeRowOf: NodeRowOf): readonly ResolverRow[] | undefined {
  const rows = new Map<string, ResolverRow>()
  for (const handle of handles) {
    const found = nodeRowOf(handle)
    const unheld = `node:${handle}`
    rows.set(found?.row ?? unheld, found ?? { row: unheld, name: FORGOTTEN_NODE })
  }
  return rows.size === 0 ? undefined : [...rows.values()]
}

/** Whether a resolver's row is of a package the build itself carries, and `own-word` for one whose row may open a connection of its own (`opensConnection`): what it did not prove may have come over that connection, not through any node. */
export type Carried = boolean | 'own-word'

/**
 * What a carried resolver's word is said by, as a held question, a name line, a pin and an offered update all say it: the nodes its reads went through for a word it did not prove (the rows main holds for them, once each),
 * else the resolver by the build's name, never an installed one's. A resolver that is `own-word` is always said by its name.
 */
export function carriedWords (said: { readonly provider: string, readonly proven: boolean, readonly provedBy?: readonly string[] | undefined }, carried: Carried, nodeRowOf: NodeRowOf): { readonly name: string, readonly throughNodes: boolean } {
  const nodes = new Set<string>()
  if (!said.proven && carried !== 'own-word') for (const handle of said.provedBy ?? []) { const found = nodeRowOf(handle); if (found !== undefined) nodes.add(found.name) }
  return nodes.size > 0 ? { name: [...nodes].join(' and '), throughNodes: true } : { name: carriedResolverName(said.provider), throughNodes: false }
}

/** A name resolver as a pin or an offered update records it (`ContentAddress.resolver`). */
type RecordedResolver = NonNullable<ContentAddress['resolver']>

/** The row of the registry whose id a pin records, as the person's name resolvers hold it now, and what the build carries of it (`Carried`); undefined for a row the browser no longer holds. */
export type HeldRowOf = (row: string) => (ResolverRow & { readonly carried: Carried }) | undefined

export const nameOfRecorded = (said: RecordedResolver, held: ReturnType<HeldRowOf>, nodeRowOf: NodeRowOf): string => held === undefined || held.carried === false ? said.provider : carriedWords(said, held.carried, nodeRowOf).name

/**
 * What a name resolver a pin or an offer records is said by: as `carriedWords` says it when the row it records is of a package the build itself carries, and as it was recorded for any other, an installed
 * resolver's name never passing for one of the build's, whether the row is still held or not.
 */
export function recordedResolverName (said: RecordedResolver, heldRowOf: HeldRowOf, nodeRowOf: NodeRowOf): string {
  return nameOfRecorded(said, said.row === undefined ? undefined : heldRowOf(said.row), nodeRowOf)
}

/**
 * The row a pinned page is held to, as the live path holds a page to the row of the mount (`resolvedBy`): the row the pin records, by the name it has now, so that what the Web3 Score providers rate it at limits the page.
 * A row the browser no longer holds, and a pin that records none, is a name resolver nobody can check: the page is held as one whose reply main could not tie to a row (`UNREPLIED_ROW`), never as one nobody rated.
 */
export function pinnedResolverRow (resolver: RecordedResolver, held: ReturnType<HeldRowOf>): ResolverRow {
  return held === undefined ? { row: UNREPLIED_ROW, name: resolver.row === undefined ? UNCHECKED_RESOLVER : FORGOTTEN_RESOLVER } : { row: held.row, name: held.name }
}

/**
 * The row a pinned page whose name leads to a key is held to besides its name resolver (`ContentAddress.reader`): the reader whose word the key's CID is, as the registry holds it now, by the name it has now,
 * so that what the Web3 Score providers rate it at limits the page. A reader the browser no longer holds, or no longer holds as one that hashes every block, said nothing the page may rest on: the page is held
 * as one whose reply main could not tie to a row (`UNREPLIED_ROW`), never as one nobody rated.
 */
export function pinnedReaderRow (reader: { readonly row: string }, installed: InstalledRows): ResolverRow {
  return Object.hasOwn(installed, reader.row) && installed[reader.row]?.checksIdentity === true ? { row: reader.row, name: rowNameOf(reader.row, installed) } : { row: UNREPLIED_ROW, name: FORGOTTEN_READER }
}
