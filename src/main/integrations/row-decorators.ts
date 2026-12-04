// What the domain adds to the list `pageList` built, once it knows more than the registry holds: a Web3 Score provider's block list, a Crypto's
// verified mark, and the folder an unpacked integration was loaded from.
import { INSTALLABLE_CRYPTO_CODES, LISTABLE_CODES } from '../../integrations/dependency-graph.js'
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
