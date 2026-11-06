// What the wallet page's Addresses view shows: for each Crypto an Account answers, the lists an address may come from and the
// addresses of one list by index. The table is derived for display only: it never takes the next unused index, never allocates a
// group, and each press asks for a few rows and no more than a fixed total, because every address is a get-key request to the
// signer. An index is labelled with the group that holds it, whoever uses it; the labels travel with the Crypto, so renaming a group
// does not make a row already drawn stale.
import { indexOf, ownIndexesOf } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import { pathForIndex } from '../../wallet/key-list.js'
import { compatibleAccounts, listVerdicts, listsFor } from '../../wallet/triage.js'
import type { SiteAddress } from '../../wallet/triage.js'
import { WALLET_CONNECT_CODES } from '../../wallet/policy/connect-policy.js'
import { accountName, addressText } from './address-views.js'
import type { AddressDeps } from './address-views.js'

/** The wallet codes in the order the page lists them: Ethereum, Bitcoin, Nostr. */
export const WALLET_CODES: readonly string[] = [...WALLET_CONNECT_CODES]

/** Rows one press derives. */
export const ROWS_PER_PRESS = 5
/** Rows of one list the page can ever derive. */
export const ROWS_IN_TOTAL = 50

export interface ListChoice {
  readonly id: string
  readonly label: string
  /** The list a caller with no choice of its own is given. */
  readonly isDefault: boolean
}

/** One Crypto the person has an Account for, with the lists its addresses may come from. */
export interface CryptoPanel {
  readonly code: string
  readonly title: string
  /** Whose Account the table is read from: the one that answers the code first. */
  readonly account: string
  /** Names the Account and so the rows: a table drawn for another Account is dropped. */
  readonly accountKey: string
  readonly lists: readonly ListChoice[]
  /** The label of the address group that holds each index, by index; an index taken for an address of the person's own is labelled as such. Any other index has none. */
  readonly labels: Readonly<Record<string, string>>
}

export interface AddressRow {
  readonly index: number
  /** Null when the Account would not give the key. */
  readonly address: string | null
  readonly path: string
}

export interface AddressRows {
  readonly rows: readonly AddressRow[]
  /** Where the next press starts, or null at the end of the table. */
  readonly next: number | null
}

const NAMES: Readonly<Record<string, string>> = { ETH_0_1: 'Ethereum', BTC_0_1: 'Bitcoin', NOSTR_0_1: 'Nostr' }

export const cryptoName = (code: string): string => NAMES[code] ?? code

/** The Cryptos that an Account can answer, each with the lists that Account can derive, default first. */
export async function cryptoPanels (deps: AddressDeps): Promise<readonly CryptoPanel[]> {
  const read = await deps.service.sources()
  const panels: CryptoPanel[] = []
  for (const code of WALLET_CODES) {
    const account = compatibleAccounts(read, code)[0]
    if (account === undefined) continue
    const lists = listsFor(read, code, account)
    if (lists.length === 0) continue
    panels.push({
      code,
      title: cryptoName(code),
      account: accountName(account.offer.summary),
      accountKey: `${account.offer.entryId}\n${account.offer.summary.id}`,
      lists: lists.map((list, at): ListChoice => ({ id: list.id, label: list.label, isDefault: at === 0 })),
      labels: labelsOf(deps.triage.state(), code)
    })
  }
  return panels
}

/** What the row of an index taken for an address no group holds says: the wallet gave it for a refund. */
export const OWN_INDEX_LABEL = 'Kept for a refund'

function labelsOf (state: TriageState, code: string): Record<string, string> {
  const labels: Record<string, string> = {}
  for (const group of state.groups) {
    const index = indexOf(group, code)
    if (index !== undefined) labels[String(index)] = group.label
  }
  for (const index of ownIndexesOf(state, code)) labels[String(index)] ??= OWN_INDEX_LABEL
  return labels
}

/** Up to `ROWS_PER_PRESS` addresses of one list from `from`, or undefined when the code, the list or the place is not one the table has. */
export async function addressRows (deps: AddressDeps, code: string, listId: string, from: number): Promise<AddressRows | undefined> {
  if (!Number.isInteger(from) || from < 0 || from >= ROWS_IN_TOTAL) return undefined
  const read = await deps.service.sources()
  const account = compatibleAccounts(read, code)[0]
  if (account === undefined) return undefined
  const verdict = listVerdicts(read, code, account).find((candidate) => candidate.ok && candidate.list.id === listId)
  if (verdict === undefined || !verdict.ok) return undefined
  const scheme = (verdict.descriptor ?? account.descriptor).algorithm.scheme
  const rows: AddressRow[] = []
  for (let index = from; index < Math.min(from + ROWS_PER_PRESS, ROWS_IN_TOTAL); index += 1) {
    const path = pathForIndex(verdict.template, index)
    if (path === null) break
    const address: SiteAddress = {
      principal: 'internal:wallet',
      code: code as SiteAddress['code'],
      accountEntryId: account.offer.entryId,
      accountId: account.offer.summary.id,
      listId,
      groupId: '',
      index,
      path,
      scheme,
      ...(verdict.list.format === undefined ? {} : { format: verdict.list.format })
    }
    rows.push({ index, address: await addressText(deps, address), path })
  }
  const end = from + rows.length
  return { rows, next: rows.length === 0 || end >= ROWS_IN_TOTAL ? null : end }
}
