// What the domain adds to the list `pageList` built, once it knows more than the registry holds: a Web3 Score provider's block list, a Crypto's
// verified mark, the folder an unpacked integration was loaded from, and the order a fresh profile holds the browser's own rows in.
import { INSTALLABLE_CRYPTO_CODES, LISTABLE_CODES } from '../../integrations/dependency-graph.js'
import { isVerifiedImplementation } from '../../integrations/grant-record.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import { unpackedSite } from '../unpacked/unpacked-words.js'
import type { PageList, PageRow } from './page-rows.js'
import { recommendedLoadOrder } from './recommended-load.js'
import type { CarriedList } from './recommended-load.js'
import { claimedSchemes, listedName } from '../../integrations/claimed-schemes.js'
import type { RevocationOf } from '../../integrations/claimed-schemes.js'
import type { SchemeOrderGroup } from './page-rows.js'
import { keepsKeysHere } from './kept-keys.js'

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

/**
 * The ids of the rows whose record earned the mark (`verified`), and of the rows of a package the build carries whose record holds no count of tests (`carried`): the build's own tests ran their vectors.
 * `isCarried` says whether the build's list pairs an origin with a package; absent, no row is.
 */
export function checkedRows (entries: readonly IntegrationEntry[], grantOf: (principal: NonNullable<IntegrationEntry['principal']>) => IntegrationGrant | undefined, isCarried: ((origin: string) => boolean) | undefined): { readonly verified: ReadonlySet<string>, readonly carried: ReadonlySet<string> } {
  const verified = new Set<string>()
  const carried = new Set<string>()
  for (const row of entries) {
    const grant = row.principal === undefined ? undefined : grantOf(row.principal)
    if (grant === undefined) continue
    if (isVerifiedImplementation(grant.conformance)) verified.add(row.id)
    else if (grant.conformance === undefined && row.origin !== undefined && isCarried?.(row.origin) === true) carried.add(row.id)
  }
  return { verified, carried }
}

/**
 * `list` with 'verified' on each row of a Crypto or an Address list, for a coin the wallet asks it for, that `isVerified` says earned it, and 'cameWithBrowser' on each such row that `isCarried` says
 * came with the build and records no count of tests: the row says that in place of the mark it cannot earn.
 */
export function withVerified (list: PageList, isVerified: (id: string) => boolean, isCarried: (id: string) => boolean = () => false): PageList {
  const asked = (row: PageRow): boolean => row.type === 'crypto' ? INSTALLABLE_CRYPTO_CODES.includes(row.key) : row.type === 'address-list' && LISTABLE_CODES.includes(row.key)
  return {
    ...list,
    rows: list.rows.map((row) => {
      if (row.builtIn || !asked(row)) return row
      if (isVerified(row.id)) return { ...row, verified: true as const }
      return isCarried(row.id) ? { ...row, cameWithBrowser: true as const } : row
    })
  }
}

/** Whether `entry` is an installed Account that holds keys in its own storage, which removing it clears. */
export function keepsKeysHere (entry: Pick<IntegrationEntry, 'builtIn' | 'declaration'>): boolean {
  return !entry.builtIn && entry.declaration?.type === 'account' && entry.declaration.descriptors.some((descriptor) => descriptor.key.held === 'here')
}

/**
 * `list` with `keepsKeys` on each row of an installed Account whose declaration has a descriptor that holds its keys `here`: the keys rest in the integration's own storage, which removal clears. Read from the
 * declaration the row holds, so it names no package and no id, and it holds for any Account of the type.
 */
export function withKeptKeys (list: PageList, entries: ReadonlyArray<Pick<IntegrationEntry, 'id' | 'builtIn' | 'declaration'>>): PageList {
<<<<<<< HEAD
  const keeping = new Set(entries.flatMap((entry) => !entry.builtIn && keepsKeysHere(entry.declaration) ? [entry.id] : []))
=======
  const keeping = new Set(entries.flatMap((entry) => keepsKeysHere(entry) ? [entry.id] : []))
>>>>>>> origin/claude/sec-v-shell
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

/**
 * The schemes served now that declare one identity, grouped by it and kept where two or more share it, each group in the person's order (`claimedSchemes`): the order the first of which is taken at
 * its word for that content. Read from the same claims the address table and every reader take, so the page shows what they use.
 */
export function schemeOrderOf (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): readonly SchemeOrderGroup[] {
  const groups = new Map<string, SchemeOrderGroup['claims'][number][]>()
  for (const claim of claimedSchemes(entries, revocationOf)) {
    if (claim.identity === undefined) continue
    const entry = entries.find((each) => each.id === claim.row && each.key === claim.scheme)
    if (entry === undefined) continue
    groups.set(claim.identity, [...(groups.get(claim.identity) ?? []), { id: claim.row, key: claim.scheme, name: listedName(entry, entries) }])
  }
  return [...groups].filter(([, claims]) => claims.length > 1).map(([identity, claims]) => ({ identity, name: recordTypeDefinition(identity)?.name ?? identity, claims }))
}

/** `list` with `schemeOrder` when two or more schemes served now share an identity; the same list otherwise. */
export function withSchemeOrder (list: PageList, entries: readonly IntegrationEntry[], revocationOf: RevocationOf): PageList {
  const order = schemeOrderOf(entries, revocationOf)
  return order.length === 0 ? list : { ...list, schemeOrder: order }
}
