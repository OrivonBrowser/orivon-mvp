// The triage over what this process holds: the registry's rows, the Accounts that can answer now and the Cryptos the build ships and
// the Address lists that are installed. The registry says which Crypto is active, which list is a code's default and what is off;
// `../../wallet/triage.ts` reads that, and this only gathers its inputs and keeps the one thing the wallet owns, the index
// each caller was given. An Account that is locked or has no setup is not offered: to a site it is as if there were none.
import type { AccountDescriptor } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { AccountProvider } from '../../wallet/account.js'
import { choiceFor, counterOf, ensureIndex, MAIN_GROUP_ID, spendableOwnIndexesOf, takeUnusedIndex } from '../../wallet/address-groups.js'
import type { AddressListInfo } from '../../wallet/address-list.js'
import { pathForIndex } from '../../wallet/key-list.js'
import { compatibleAccounts, listsFor, listVerdicts, siteAddressFor, type AccountOffer, type CryptoOffer, type SiteAddress, type SiteAddressRefusal, type SiteAddressOptions, type SiteAddressResult, type TriageSources } from '../../wallet/triage.js'
import type { ModuleKind } from '../../standards/module-format.js'
import type { CryptoClient } from './crypto-client.js'
import type { ListsWanted } from './installed-cryptos.js'
import type { TriageStore } from './triage-store.js'
import type { WalletEvents } from './wallet-events.js'

/** The one question the wallet's views ask a Crypto about an address. */
export type Speller = Pick<CryptoClient, 'addressFromKey'>

/** An Account provider and the registry row that stands for it. */
export interface AccountSource {
  readonly entryId: string
  readonly provider: AccountProvider
}

export interface WalletServiceDeps {
  readonly entries: () => readonly IntegrationEntry[]
  readonly accounts: () => readonly AccountSource[]
  readonly triage: TriageStore
  /** The kind of a standard module, for an Account that reaches its key through a network code. */
  readonly kindOf: (code: string) => ModuleKind | undefined
  readonly events: WalletEvents
  /** The Cryptos the person installed, beside the ones the build ships, and every Address list: the build's own lists are installed rows like any other. Left out, no Address list is offered. */
  readonly installed?: (wanted?: ListsWanted) => Promise<{ readonly cryptos: readonly CryptoOffer[], readonly lists: readonly AddressListInfo[] }>
  /** Resolves once the first list of each Account whose first read is on its way has ended (`InstalledAccounts.firstReadsEnd`). Left out, a call that finds no Account is refused at once. */
  readonly firstReadsEnd?: () => Promise<void>
  readonly log?: (message: string) => void
  /** How the active Crypto of a code spells a key. Left out, no address is spelled. */
  readonly speller?: (code: string) => Speller | undefined
}

/** The Cryptos the build ships as rows of its own: none, every Crypto of a coin is an installed row of the wallet package. */
const CRYPTOS: readonly CryptoOffer[] = []

/**
 * Why no fresh address was given, beyond the reasons a site's address is refused for: the code has taken as many as the balance reads, has none
 * left, the state could not be saved, the caller's proof of the address failed or the caller gave up first, or the counter ran on under the caller each time.
 */
export type FreshAddressRefusal = SiteAddressRefusal | 'too-many' | 'exhausted' | 'unwritable' | 'unproven' | 'stopped' | 'moved'

/** What a caller does with the address before it is kept: `prove` says whether it can be used, `signal` ends the wait. */
export interface FreshAddressCheck {
  /** Called with the address at the counter's next index while no index is taken; a false answer leaves the counter where it was. */
  readonly prove?: (address: SiteAddress) => Promise<boolean>
  /** An aborted signal at the moment the index would be taken leaves the counter where it was. */
  readonly signal?: AbortSignal
}

/** Times the counter may run on under a caller before the wallet gives up, each time because another address was taken at once. */
const FRESH_ATTEMPTS = 3

export type FreshAddressResult = { readonly ok: true, readonly address: SiteAddress } | { readonly ok: false, readonly reason: FreshAddressRefusal }

export interface WalletService {
  /** The inputs of the triage as they are now. Accounts are asked each time: a keystore changes under it. */
  sources: () => Promise<TriageSources>
  /** Whether an Account can answer for the active Crypto of `code` now. */
  available: (code: string) => Promise<boolean>
  /** Where `principal`'s address for `code` is. A caller with no index yet is given the next one, kept before it is returned. */
  siteAddress: (principal: string, code: string, options?: Pick<SiteAddressOptions, 'anyAccount'>) => Promise<SiteAddressResult>
  /**
   * An address of `code` that no caller or group holds, on the Account and the list `principal` is given: the code's next unused index,
   * kept before it is returned, so it is never handed to anyone else, and listed among the state's own indexes, so the balance reads it wherever it lies.
   * Its `groupId` is the principal's own, and the group does not hold it. The index is kept last: `check.prove` sees the address first, and an index
   * is taken only if the proof held, the caller has not given up, and the counter is still where the address was made.
   */
  freshAddress: (principal: string, code: string, check?: FreshAddressCheck) => Promise<FreshAddressResult>
  /** The indexes of `code` taken for the person's own receiving (`freshAddress`), less any a group other than the main one holds: no site's separate address is among them. */
  ownIndexes: (code: string) => readonly number[]
  /** The lists a caller may choose among for `code`, default first, as the account that would answer can derive them. */
  usableLists: (code: string) => Promise<readonly { readonly id: string, readonly label: string, readonly format?: string, readonly isDefault: boolean }[]>
  /** The provider behind a registry row of the Accounts. */
  accountOf: (entryId: string) => AccountProvider | undefined
  /** What spells a key of `code` for the person, or undefined when no Crypto of it may answer now. */
  speller: (code: string) => Speller | undefined
  /** Calls `listener` when the triage or the registry changes. Returns the removal. */
  onChange: (listener: () => void) => () => void
}

export function createWalletService (deps: WalletServiceDeps): WalletService {
  const log = deps.log ?? ((message: string) => { console.warn(message) })

  async function offersOf (source: AccountSource): Promise<AccountOffer[]> {
    try {
      const summaries = (await source.provider.accountList()).filter((summary) => summary.state === 'ready')
      return await Promise.all(summaries.map(async (summary): Promise<AccountOffer> => {
        const descriptors: readonly AccountDescriptor[] = await source.provider.getAccountDescriptor(summary.id)
        return { entryId: source.entryId, summary, descriptors }
      }))
    } catch (error) {
      log(`[wallet] an Account could not be listed: ${(error as Error).message}`)
      return []
    }
  }

  async function sources (wanted?: ListsWanted): Promise<TriageSources> {
    const accounts = (await Promise.all(deps.accounts().map(offersOf))).flat()
    const kinds: Record<string, ModuleKind> = {}
    for (const offer of accounts) {
      for (const descriptor of offer.descriptors) {
        const code = descriptor.key.transport
        const kind = code === undefined ? undefined : deps.kindOf(code)
        if (code !== undefined && kind !== undefined) kinds[code] = kind
      }
    }
    const installed = await deps.installed?.(wanted) ?? { cryptos: [], lists: [] }
    return { entries: deps.entries(), cryptos: [...CRYPTOS, ...installed.cryptos], lists: installed.lists, accounts, kinds }
  }

  /** A refusal an Account or a list still on its first read gives: what it names may not have been read yet. */
  const MAY_BE_UNREAD: ReadonlySet<string> = new Set<SiteAddressRefusal>(['no-account', 'account-unavailable', 'no-list', 'list-unavailable'])

  /**
   * Where the caller's address for `code` is. Only the lists of `code` are read. A call refused for what has not been read yet waits for the first reads that are on their way (the Accounts', and the lists of this code),
   * each until its own deadline, and asks again once: a host that is starting is not an Account or a list that is not there.
   */
  async function siteAddress (principal: string, code: string, options: Pick<SiteAddressOptions, 'anyAccount'> = {}): Promise<SiteAddressResult> {
    let read = await sources({ code })
    let first = siteAddressFor(read, deps.triage.state(), principal, code, options)
    if (!first.ok && MAY_BE_UNREAD.has(first.reason)) {
      await deps.firstReadsEnd?.()
      read = await sources({ code, settled: true })
      first = siteAddressFor(read, deps.triage.state(), principal, code, options)
    }
    if (first.ok || first.reason !== 'no-index') return first
    const groupId = choiceFor(deps.triage.state(), principal, code)?.groupId ?? MAIN_GROUP_ID
    // Kept before it is used: a restart must never hand the same index to a second caller.
    if (!deps.triage.edit((state) => ensureIndex(state, groupId, code)).ok) return first
    return siteAddressFor(read, deps.triage.state(), principal, code, options)
  }

  return {
    sources,
    async available (code) {
      // Whether an Account answers is decided on the Accounts and the Cryptos: no Address list host is started for it.
      return compatibleAccounts(await sources({ none: true }), code).length > 0
    },
    siteAddress,
    async freshAddress (principal, code, check): Promise<FreshAddressResult> {
      for (let attempt = 0; attempt < FRESH_ATTEMPTS; attempt++) {
        const held = await siteAddress(principal, code)
        if (!held.ok) return held
        const read = await sources()
        const { address } = held
        const account = compatibleAccounts(read, code).find((candidate) => candidate.offer.entryId === address.accountEntryId && candidate.offer.summary.id === address.accountId)
        const list = account === undefined ? undefined : listVerdicts(read, code, account).find((verdict) => verdict.ok && verdict.list.id === address.listId)
        if (list?.ok !== true) return { ok: false, reason: 'list-unavailable' }
        // The address of the next index is made and proved while nothing is taken, so a proof that fails every time uses up no index.
        const before = deps.triage.state()
        const dry = takeUnusedIndex(before, code)
        if (!dry.ok) return { ok: false, reason: dry.reason === 'too-many' || dry.reason === 'exhausted' ? dry.reason : 'no-index' }
        const index = counterOf(before, code)
        const path = pathForIndex(list.template, index)
        if (path === null) return { ok: false, reason: 'no-index' }
        const fresh: SiteAddress = { ...address, index, path }
        if (check?.prove !== undefined && !await check.prove(fresh).catch(() => false)) return { ok: false, reason: 'unproven' }
        if (check?.signal?.aborted === true) return { ok: false, reason: 'stopped' }
        // Kept before it is used: a restart must never hand the same index to a second address. Nothing awaits between the check above and this edit.
        const taken = deps.triage.edit((state) => takeUnusedIndex(state, code, index))
        if (taken.ok) return { ok: true, address: fresh }
        if (taken.reason !== 'moved') return { ok: false, reason: taken.reason === 'too-many' || taken.reason === 'exhausted' || taken.reason === 'unwritable' ? taken.reason : 'no-index' }
      }
      return { ok: false, reason: 'moved' }
    },
    ownIndexes: (code) => spendableOwnIndexesOf(deps.triage.state(), code),
    async usableLists (code) {
      const read = await sources()
      const account = compatibleAccounts(read, code)[0]
      const defaultRow = read.entries.find((entry) => entry.type === 'address-list' && entry.key === code && entry.isDefault === true)
      return listsFor(read, code, account).map((list) => ({ id: list.id, label: list.label, ...(list.format === undefined ? {} : { format: list.format }), isDefault: list.id === defaultRow?.id }))
    },
    accountOf: (entryId) => deps.accounts().find((source) => source.entryId === entryId)?.provider,
    speller: (code) => deps.speller?.(code),
    onChange: deps.events.onChange
  }
}
