// The triage: a pure view over the registry's rows. The registry alone says which Crypto is active, which list is a
// code's default and what is idle or off; nothing here copies that. The views join those rows to the plain data each
// provider reported about itself, and `siteAddressFor` adds the one thing kept here, the person's derivation choice.

import type { AccountDescriptor, StandardCode } from '../contracts/index.js'
import { entriesOf, activeFor } from '../integrations/registry-model.js'
import type { IntegrationEntry } from '../integrations/registry-model.js'
import type { AccountSummary } from './account.js'
import { choiceFor, groupOf, indexOf, MAIN_GROUP_ID } from './address-groups.js'
import type { TriageState } from './address-groups.js'
import type { AddressListInfo, DerivationListInfo } from './address-list.js'
import type { ModuleKind } from '../standards/module-format.js'
import { descriptorServes, listFits } from './compatibility.js'
import type { ListRefusal, ServeRefusal } from './compatibility.js'
import type { CryptoRequires } from './crypto.js'
import type { KindOf } from './descriptor.js'
import { pathForIndex } from './key-list.js'
import type { PathTemplate } from './key-list.js'

/** What the active row of a crypto code needs, reported by the Crypto behind registry row `id`. */
export interface CryptoOffer {
  readonly id: string
  readonly code: StandardCode
  readonly requires: CryptoRequires
}

/** One account of the provider behind registry row `entryId`, with the descriptors it reported. */
export interface AccountOffer {
  readonly entryId: string
  readonly summary: AccountSummary
  readonly descriptors: readonly AccountDescriptor[]
}

/** Everything a view reads, as plain data: the registry's rows and what each provider reported. */
export interface TriageSources {
  readonly entries: readonly IntegrationEntry[]
  readonly cryptos: readonly CryptoOffer[]
  /** Matched to registry rows by `id` and `code`; a list with no row, or a row with no list, is not offered. */
  readonly lists: readonly AddressListInfo[]
  readonly accounts: readonly AccountOffer[]
  /** The module kind of each code a descriptor may name as its transport, from the standards registry. A code missing here is not a network code. */
  readonly kinds: Readonly<Record<string, ModuleKind>>
}

const kindOfIn = (sources: TriageSources): KindOf => (code) => Object.hasOwn(sources.kinds, code) ? sources.kinds[code] : undefined

export interface CompatibleAccount {
  readonly offer: AccountOffer
  /** The first descriptor of the account that serves the Crypto. */
  readonly descriptor: AccountDescriptor
}

export type AccountVerdict =
  | ({ readonly ok: true } & CompatibleAccount)
  | { readonly ok: false, readonly offer: AccountOffer, readonly reason: ServeRefusal | 'no-crypto' | 'provider-off' }

export type ListVerdict =
  | { readonly ok: true, readonly list: DerivationListInfo, readonly template: PathTemplate, readonly isDefault: boolean, readonly descriptor?: AccountDescriptor }
  | { readonly ok: false, readonly list: AddressListInfo, readonly reason: ListRefusal, readonly isDefault: boolean }

export type SiteAddressRefusal = 'no-crypto' | 'no-account' | 'account-unavailable' | 'no-list' | 'list-unavailable' | 'no-index'

/** Where a calling Principal's address for a code is: the account, the path and the scheme to ask it with. */
export interface SiteAddress {
  readonly principal: string
  readonly code: StandardCode
  readonly accountEntryId: string
  readonly accountId: string
  readonly listId: string
  readonly groupId: string
  readonly index: number
  readonly path: string
  readonly scheme: string
  readonly format?: string
}

export type SiteAddressResult = { readonly ok: true, readonly address: SiteAddress } | { readonly ok: false, readonly reason: SiteAddressRefusal }

/** What the active Crypto of a code needs; undefined when none is active. */
export function requiresFor (sources: TriageSources, code: string): CryptoRequires | undefined {
  const row = activeFor(sources.entries, 'crypto', code)
  return row === undefined ? undefined : sources.cryptos.find((offer) => offer.id === row.id && offer.code === code)?.requires
}

/** Accounts in the order a default is taken: their provider's place in the registry, then the oldest, then the id. */
function orderedAccounts (sources: TriageSources): Array<{ offer: AccountOffer, row: IntegrationEntry | undefined }> {
  return sources.accounts
    .map((offer) => ({ offer, row: sources.entries.find((entry) => entry.id === offer.entryId && entry.type === 'account') }))
    .sort((a, b) => (a.row?.order ?? Infinity) - (b.row?.order ?? Infinity) || a.offer.summary.createdAt - b.offer.summary.createdAt || a.offer.summary.id.localeCompare(b.offer.summary.id))
}

/** Every account with whether, and if not why, it can serve the active Crypto of `code`. The first served is the default account. */
export function accountVerdicts (sources: TriageSources, code: string): AccountVerdict[] {
  const requires = requiresFor(sources, code)
  return orderedAccounts(sources).map(({ offer, row }): AccountVerdict => {
    if (row?.state !== 'on') return { ok: false, offer, reason: 'provider-off' }
    if (requires === undefined) return { ok: false, offer, reason: 'no-crypto' }
    let first: ServeRefusal = 'no-descriptor'
    for (const [at, descriptor] of offer.descriptors.entries()) {
      const refusal = descriptorServes(descriptor, requires, kindOfIn(sources))
      if (refusal === null) return { ok: true, offer, descriptor }
      if (at === 0) first = refusal
    }
    return { ok: false, offer, reason: first }
  })
}

/** The accounts that can serve the active Crypto of `code`, default first. */
export function compatibleAccounts (sources: TriageSources, code: string): CompatibleAccount[] {
  return accountVerdicts(sources, code).flatMap((verdict) => verdict.ok ? [{ offer: verdict.offer, descriptor: verdict.descriptor }] : [])
}

/**
 * Every address list that is on for `code`, with whether it may give a site an address and if not why. The registry's
 * default row comes first, then the others in the person's order. With an `account`, a list the account cannot derive
 * is refused; the account's descriptor that derives the list is carried on the verdict. Fixed lists are in here so a view can show them, always refused as `view-only`.
 */
export function listVerdicts (sources: TriageSources, code: string, account?: CompatibleAccount): ListVerdict[] {
  const requires = requiresFor(sources, code)
  const kind = kindOfIn(sources)
  const rows = entriesOf(sources.entries, 'address-list', code).filter((row) => row.state === 'on')
  const first = rows.find((row) => row.isDefault === true)
  const ordered = first === undefined ? rows : [first, ...rows.filter((row) => row !== first)]
  return ordered.flatMap((row): ListVerdict[] => {
    const list = sources.lists.find((info) => info.id === row.id && info.code === code)
    if (list === undefined) return []
    const isDefault = row.isDefault === true
    if (account === undefined) {
      const fit = listFits(list, requires)
      return fit.ok && list.kind === 'derivation' ? [{ ok: true, list, template: fit.template, isDefault }] : [{ ok: false, list, reason: fit.ok ? 'view-only' : fit.reason, isDefault }]
    }
    const candidates = requires === undefined ? [] : account.offer.descriptors.filter((candidate) => descriptorServes(candidate, requires, kind) === null)
    let refusal: ListRefusal | undefined
    for (const candidate of candidates.length === 0 ? [account.descriptor] : candidates) {
      const fit = listFits(list, requires, candidate)
      if (fit.ok && list.kind === 'derivation') return [{ ok: true, list, template: fit.template, isDefault, descriptor: candidate }]
      refusal ??= fit.ok ? 'view-only' : fit.reason
      if (refusal === 'view-only' || refusal === 'bad-template' || refusal === 'no-crypto' || refusal === 'outside-crypto') break
    }
    return [{ ok: false, list, reason: refusal ?? 'view-only', isDefault }]
  })
}

/**
 * The derivation lists a site may be given for `code`, default first. A default that is fixed, or that the Crypto or
 * the account cannot use, is skipped, so the first usable list takes its place.
 */
export function listsFor (sources: TriageSources, code: string, account?: CompatibleAccount): DerivationListInfo[] {
  return listVerdicts(sources, code, account).flatMap((verdict) => verdict.ok ? [verdict.list] : [])
}

/** Where a caller's address for a code may be, and the account it is of when the person chose one. */
export interface CallerPlace {
  readonly path: string
  readonly scheme: string
  readonly format?: string
  readonly account?: { readonly entryId: string, readonly id: string }
}

/**
 * Where `principal`'s address for `code` may be, told without an account answering: one place for each list that may give it, at the index its group holds. None for a caller whose
 * group holds no index, which was never given an address; undefined when a list that is on has not described itself, as the address may be on that one.
 */
export function placesOfCaller (sources: TriageSources, state: TriageState, principal: string, code: string): readonly CallerPlace[] | undefined {
  const choice = choiceFor(state, principal, code)
  const group = groupOf(state, choice?.groupId ?? MAIN_GROUP_ID)
  const index = group === undefined ? undefined : indexOf(group, code)
  if (index === undefined) return []
  const requires = requiresFor(sources, code)
  const lists = listVerdicts(sources, code)
  if (requires === undefined || lists.length < entriesOf(sources.entries, 'address-list', code).filter((row) => row.state === 'on').length) return undefined
  const account = choice?.accountId === undefined || choice.accountEntryId === undefined ? undefined : { entryId: choice.accountEntryId, id: choice.accountId }
  return lists.flatMap((verdict): CallerPlace[] => {
    if (!verdict.ok || (choice?.listId !== undefined && verdict.list.id !== choice.listId)) return []
    const path = pathForIndex(verdict.template, index)
    return path === null ? [] : [{ path, scheme: requires.scheme, ...(verdict.list.format === undefined ? {} : { format: verdict.list.format }), ...(account === undefined ? {} : { account }) }]
  })
}

export interface SiteAddressOptions {
  /** Reads as if the caller had chosen no account, for a question about one whose chosen Account is gone. */
  readonly anyAccount?: true
  /** Reads the index on this list instead of the choice's, for a purpose that uses another list at the same index (a Taproot address beside a SegWit one). Nothing is stored. */
  readonly listId?: string
}

/**
 * Where a calling Principal's address for `code` is. The choice is keyed on that Principal alone: an integration called
 * on behalf of a site has its own choice, so it is never handed the site's separate address. A Principal with no
 * choice gets the main group, the default account and the first usable list. Answers `no-index` when the group holds
 * no index for the code yet; the caller then runs `ensureIndex` and asks again.
 */
export function siteAddressFor (sources: TriageSources, state: TriageState, principal: string, code: string, options: SiteAddressOptions = {}): SiteAddressResult {
  const refuse = (reason: SiteAddressRefusal): SiteAddressResult => ({ ok: false, reason })
  if (requiresFor(sources, code) === undefined) return refuse('no-crypto')
  const held = choiceFor(state, principal, code)
  const choice = held !== undefined && options.anyAccount === true ? { ...held, accountId: undefined, accountEntryId: undefined } : held
  const accounts = compatibleAccounts(sources, code)
  const account = choice?.accountId === undefined
    ? accounts[0]
    : accounts.find((candidate) => candidate.offer.entryId === choice.accountEntryId && candidate.offer.summary.id === choice.accountId)
  if (account === undefined) return refuse(choice?.accountId === undefined ? 'no-account' : 'account-unavailable')
  const wanted = options.listId ?? choice?.listId
  const usable = listVerdicts(sources, code, account).flatMap((verdict) => verdict.ok ? [verdict] : [])
  const list = wanted === undefined ? usable[0] : usable.find((verdict) => verdict.list.id === wanted)
  if (list === undefined) return refuse(wanted === undefined ? 'no-list' : 'list-unavailable')
  const groupId = choice?.groupId ?? MAIN_GROUP_ID
  const group = groupOf(state, groupId)
  const index = group === undefined ? undefined : indexOf(group, code)
  const path = index === undefined ? null : pathForIndex(list.template, index)
  if (index === undefined || path === null) return refuse('no-index')
  return {
    ok: true,
    address: {
      principal,
      code,
      accountEntryId: account.offer.entryId,
      accountId: account.offer.summary.id,
      listId: list.list.id,
      groupId,
      index,
      path,
      scheme: (list.descriptor ?? account.descriptor).algorithm.scheme,
      ...(list.list.format === undefined ? {} : { format: list.list.format })
    }
  }
}
