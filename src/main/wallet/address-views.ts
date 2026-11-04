// What a caller's address for a wallet code is, spelled for the person: the address, whose Account holds it, the lists it could come
// from and the address on each, and the other group's address when there is one. Computed in main from the triage and the
// Account's public key, never from anything a page said; a page learns an address only from its own `getAddresses`.
import { choiceFor, groupOf, indexOf, MAIN_GROUP_ID } from '../../wallet/address-groups.js'
import type { TriageState } from '../../wallet/address-groups.js'
import type { AccountSummary } from '../../wallet/account.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import { createEthCrypto } from '../../wallet/eth/eth-crypto.js'
import { createNostrCrypto } from '../../wallet/nostr/nostr-crypto.js'
import { compatibleAccounts, listsFor, siteAddressFor } from '../../wallet/triage.js'
import type { SiteAddress, TriageSources } from '../../wallet/triage.js'
import type { TriageStore } from './triage-store.js'
import type { WalletService } from './wallet-service.js'

export interface AddressDeps {
  readonly service: Pick<WalletService, 'sources' | 'siteAddress' | 'accountOf'>
  readonly triage: Pick<TriageStore, 'state'>
}

const unreachable = async (): Promise<never> => { throw new Error('no network is read to spell an address') }

/** The Crypto that spells an address of `code`. It is asked for nothing but `addressFromKey`, so it is handed no way to read a chain. */
function spellerFor (code: string): CryptoProvider | undefined {
  if (code === 'ETH_0_1') return createEthCrypto({ net: unreachable })
  if (code === 'BTC_0_1') return createBtcCrypto({ publicKey: async () => null, getTransaction: async () => null })
  if (code === 'NOSTR_0_1') return createNostrCrypto()
  return undefined
}

/** What the person is told the code is about, in the words of a row of the site info and of the question. */
export const CODE_TITLES: Readonly<Record<string, string>> = {
  ETH_0_1: 'Ethereum address',
  BTC_0_1: 'Bitcoin address',
  NOSTR_0_1: 'Nostr key'
}

/** The address as the Crypto of its code spells it, or null when the Account will not give the key. */
export async function addressText (deps: AddressDeps, address: SiteAddress): Promise<string | null> {
  const account = deps.service.accountOf(address.accountEntryId)
  const speller = spellerFor(address.code)
  if (account === undefined || speller === undefined) return null
  const key = await account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }).catch(() => null)
  if (key === null || !key.ok) return null
  return await speller.addressFromKey(key.publicKey, { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }).catch(() => null)
}

/** An address cut for a line of the question or a row: the start, to compare, and the end, where it differs. */
export function shortAddress (text: string): string {
  return text.length <= 20 ? text : `${text.slice(0, 8)}…${text.slice(-6)}`
}

/** What a built-in Account says for where it is. */
export const THIS_COMPUTER = 'this computer'

/** Where an Account's accounts are kept, in the browser's words: the host of the origin the Account was installed from, which the registry says and the Account cannot, or this computer for the built-in. */
export function accountWhere (summary: Pick<AccountSummary, 'providerOrigin'>): string {
  if (summary.providerOrigin === 'builtin') return THIS_COMPUTER
  return URL.canParse(summary.providerOrigin) ? new URL(summary.providerOrigin).host : 'a site'
}

/** The account as a line of the question names it: `Main account` for the built-in, `Savings from shop.example` for an installed Account's. */
export function accountName (summary: Pick<AccountSummary, 'label' | 'providerOrigin'>): string {
  return summary.providerOrigin === 'builtin' ? summary.label : `${summary.label} from ${accountWhere(summary)}`
}

export interface ListView {
  readonly id: string
  readonly label: string
  readonly selected: boolean
  /** The address this list gives the caller, in full. */
  readonly text: string | null
}

export interface AddressView {
  readonly principal: string
  readonly code: string
  readonly title: string
  /** The address the caller has now. */
  readonly text: string
  readonly accountLabel: string
  /** The registry row and the id of the account the address comes from. */
  readonly accountEntryId: string
  readonly accountId: string
  readonly separate: boolean
  /** The caller's address in the main group, and in its own group when it has one. */
  readonly mainText: string | null
  readonly separateText: string | null
  readonly listId: string
  readonly lists: readonly ListView[]
}

/** The state as it would read if `principal` held `groupId` for `code`, so the address on the other side of a choice can be spelled without making it. */
export function withGroup (state: TriageState, principal: string, code: string, groupId: string): TriageState {
  const held = choiceFor(state, principal, code)
  const others = state.choices.filter((choice) => choice !== held)
  return { ...state, choices: [...others, { ...(held ?? { principal, code }), groupId }] }
}

/** The group of its own `principal` holds or last held, if it was ever given one: the one a choice of an address of its own returns to. */
export function ownGroupOf (state: TriageState, principal: string): string | undefined {
  const mine = state.choices.filter((choice) => choice.principal === principal)
  return mine.find((choice) => choice.groupId !== MAIN_GROUP_ID)?.groupId ?? mine.find((choice) => choice.ownGroupId !== undefined)?.ownGroupId
}

function accountLabelOf (read: TriageSources, entryId: string, accountId: string): string {
  const summary = read.accounts.find((offer) => offer.entryId === entryId && offer.summary.id === accountId)?.summary
  return summary === undefined ? 'Account' : accountName(summary)
}

async function textIn (deps: AddressDeps, read: TriageSources, state: TriageState, principal: string, code: string, listId?: string): Promise<string | null> {
  const found = siteAddressFor(read, state, principal, code, listId === undefined ? {} : { listId })
  return found.ok ? await addressText(deps, found.address) : null
}

/** The caller's address for `code` read on another list at the index it already holds, or null when that list cannot give one. Nothing is stored. */
export async function addressOnList (deps: AddressDeps, principal: string, code: string, listId: string): Promise<string | null> {
  return await textIn(deps, await deps.service.sources(), deps.triage.state(), principal, code, listId)
}

/** The caller's address for `code` with everything a row draws, or undefined when no Account can answer for it. A caller with no index yet is given the next one first, as its first call would. */
export async function viewFor (deps: AddressDeps, principal: string, code: string): Promise<AddressView | undefined> {
  const found = await deps.service.siteAddress(principal, code)
  if (!found.ok) return undefined
  const { address } = found
  const text = await addressText(deps, address)
  if (text === null) return undefined
  const read = await deps.service.sources()
  const state = deps.triage.state()
  const heldGroup = choiceFor(state, principal, code)?.groupId
  const separate = heldGroup !== undefined && heldGroup !== MAIN_GROUP_ID
  const account = compatibleAccounts(read, code).find((candidate) => candidate.offer.entryId === address.accountEntryId && candidate.offer.summary.id === address.accountId)
  const lists = await Promise.all(listsFor(read, code, account).map(async (list): Promise<ListView> => ({ id: list.id, label: list.label, selected: list.id === address.listId, text: await textIn(deps, read, state, principal, code, list.id) })))
  const own = separate ? heldGroup : ownGroupOf(state, principal)
  const ownGroup = own === undefined ? undefined : groupOf(state, own)
  const hasOwn = own !== undefined && ownGroup !== undefined && indexOf(ownGroup, code) !== undefined
  return {
    principal,
    code,
    title: CODE_TITLES[code] ?? code,
    text,
    accountLabel: accountLabelOf(read, address.accountEntryId, address.accountId),
    accountEntryId: address.accountEntryId,
    accountId: address.accountId,
    separate,
    mainText: separate ? await textIn(deps, read, withGroup(state, principal, code, MAIN_GROUP_ID), principal, code) : text,
    separateText: separate ? text : hasOwn ? await textIn(deps, read, withGroup(state, principal, code, own), principal, code) : null,
    listId: address.listId,
    lists
  }
}

/** One account that could answer for a code, with the address it would give the caller. */
export interface AccountView {
  readonly entryId: string
  readonly accountId: string
  /** The account's own label, cleaned by the Account's proxy. */
  readonly label: string
  readonly where: string
  /** The address in full, or null when the account will not give the key. */
  readonly text: string | null
  /** The account the caller is given now. */
  readonly selected: boolean
}

/** The state as it would read if `principal` held `account` for `code`, keeping its list only when that account can derive it. */
export function withAccount (state: TriageState, principal: string, code: string, account: { readonly entryId: string, readonly accountId: string }, keepList: boolean): TriageState {
  const held = choiceFor(state, principal, code)
  const others = state.choices.filter((choice) => choice !== held)
  const { listId, ...rest } = held ?? { principal, code, groupId: MAIN_GROUP_ID }
  return { ...state, choices: [...others, { ...rest, ...(keepList && listId !== undefined ? { listId } : {}), accountEntryId: account.entryId, accountId: account.accountId }] }
}

/**
 * The accounts that can answer for `code`, default first, each with the address it would give `principal`; none when fewer than two
 * could, because there is then nothing to choose. The caller's own address (its group and index) is the one every account is asked at.
 */
export async function accountViewsFor (deps: AddressDeps, principal: string, code: string): Promise<readonly AccountView[]> {
  const found = await deps.service.siteAddress(principal, code)
  if (!found.ok) return []
  const read = await deps.service.sources()
  const candidates = compatibleAccounts(read, code)
  if (candidates.length < 2) return []
  const state = deps.triage.state()
  const held = choiceFor(state, principal, code)
  return await Promise.all(candidates.map(async (candidate): Promise<AccountView> => {
    const { entryId, summary } = candidate.offer
    const keepList = held?.listId !== undefined && listsFor(read, code, candidate).some((list) => list.id === held.listId)
    return {
      entryId,
      accountId: summary.id,
      label: summary.label,
      where: accountWhere(summary),
      text: await textIn(deps, read, withAccount(state, principal, code, { entryId, accountId: summary.id }, keepList), principal, code),
      selected: entryId === found.address.accountEntryId && summary.id === found.address.accountId
    }
  }))
}
