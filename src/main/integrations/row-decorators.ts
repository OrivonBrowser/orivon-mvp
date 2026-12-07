// What the domain adds to the list `pageList` built, once it knows more than the registry holds: a Web3 Score provider's block list, a Crypto's
// verified mark, the folder an unpacked integration was loaded from, and the order a fresh profile holds the browser's own rows in.
import { INSTALLABLE_CRYPTO_CODES, LISTABLE_CODES } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'
import { unpackedSite } from '../unpacked/unpacked-words.js'
import type { PageList, PageRow } from './page-rows.js'
import { recommendedLoadOrder } from './recommended-load.js'
import type { CarriedList } from './recommended-load.js'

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

/** `list` with `recommendedLoad`: the load order's rows the browser itself recommends an order for, in the order a fresh profile holds them (`recommendedLoadOrder`). */
export function withRecommendedLoad (list: PageList, entries: readonly IntegrationEntry[], packages: CarriedList | undefined): PageList {
  return { ...list, recommendedLoad: recommendedLoadOrder(entries, packages ?? {}) }
}
