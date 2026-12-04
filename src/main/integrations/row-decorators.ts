// What the domain adds to the list `pageList` built, once it knows more than the registry holds: a Web3 Score provider's block list, a Crypto's
// verified mark, the memory a background host costs, and the folder an unpacked integration was loaded from.
import { INSTALLABLE_CRYPTO_CODES, LISTABLE_CODES } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'
import { unpackedSite } from '../unpacked/unpacked-words.js'
import type { PageList, PageRow } from './page-rows.js'

/** What the domain knows of the block lists of the Web3 Score providers. */
export interface BlockListFacts {
  readonly isOn: (id: string) => boolean
  readonly noteOf: (id: string) => string | undefined
}

/** `list` with the block list of each Web3 Score provider's row. */
export function withBlockLists (list: PageList, facts: BlockListFacts): PageList {
  return {
    ...list,
    rows: list.rows.map((row) => {
      if (row.type !== 'web3-score') return row
      const note = facts.noteOf(row.id)
      return { ...row, blockList: { on: facts.isOn(row.id), ...(note === undefined ? {} : { note }) } }
    })
  }
}

/** `list` with 'verified' on each row of a Crypto or an Address list, for a coin the wallet asks it for, that `isVerified` says earned it. */
export function withVerified (list: PageList, isVerified: (id: string) => boolean): PageList {
  const asked = (row: PageRow): boolean => row.type === 'crypto' ? INSTALLABLE_CRYPTO_CODES.includes(row.key) : row.type === 'address-list' && LISTABLE_CODES.includes(row.key)
  return {
    ...list,
    rows: list.rows.map((row) => !row.builtIn && asked(row) && isVerified(row.id) ? { ...row, verified: true as const } : row)
  }
}

/**
 * `list` with `keepsKeys` on each row of an installed Account whose declaration has a descriptor that holds its keys `here`: the keys rest in the integration's own storage, which removal clears. Read from the
 * declaration the row holds, so it names no package and no id, and it holds for any Account of the type.
 */
export function withKeptKeys (list: PageList, entries: ReadonlyArray<Pick<IntegrationEntry, 'id' | 'builtIn' | 'declaration'>>): PageList {
  const keeping = new Set(entries.flatMap((entry) => !entry.builtIn && entry.declaration?.type === 'account' && entry.declaration.descriptors.some((descriptor) => descriptor.key.held === 'here') ? [entry.id] : []))
  return keeping.size === 0 ? list : { ...list, rows: list.rows.map((row) => keeping.has(row.id) ? { ...row, keepsKeys: true as const } : row) }
}

/** The words a row wears while its integration's host runs in the background pool. */
export const hostCostWords = (costMb: number): string => `Runs in the background, about ${String(costMb)} MB`

/**
 * `list` with each row whose integration has a host in the background pool now saying so, after the note it already had. `costOf` answers by
 * principal with that host's cost in MB, or undefined when none runs in the background.
 */
export function withHostCosts (list: PageList, entries: ReadonlyArray<Pick<IntegrationEntry, 'id' | 'principal'>>, costOf: (principal: string) => number | undefined): PageList {
  const principalOf = new Map(entries.flatMap((entry) => entry.principal === undefined ? [] : [[entry.id, entry.principal] as const]))
  return {
    ...list,
    rows: list.rows.map((row) => {
      const principal = principalOf.get(row.id)
      const cost = principal === undefined ? undefined : costOf(principal)
      return cost === undefined ? row : { ...row, note: row.note === undefined ? hostCostWords(cost) : `${row.note} \u00b7 ${hostCostWords(cost)}` }
    })
  }
}

/**
 * `list` with each row of an integration loaded from a folder drawing `Unpacked · <the folder's name>` where a site is drawn, and `Unpacked` alone when
 * `folderName` no longer knows the folder. Such a row is never a site's and never the browser's, so it is never drawn as one or as 'Built in'.
 */
export function withUnpacked (list: PageList, folderName: (origin: string) => string | undefined): PageList {
  return {
    ...list,
    rows: list.rows.map((row) => {
      const origin = row.site === undefined ? undefined : `https://${row.site}`
      return origin !== undefined && isUnpackedOrigin(origin) ? { ...row, site: unpackedSite(folderName(origin)) } : row
    })
  }
}
