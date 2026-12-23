// The Cryptos and Address lists the person installed, as the wallet reads them. The registry says which Crypto of a code is active; this
// gives the wallet what it needs of an installed one: the offer the triage matches to the row, the Crypto that answers a call, and the
// Address lists described through their channel, held against the lists accepted before them in the registry's order. A Crypto that Orivon turned off, or that keeps
// failing, is handed back to the built-in beside it for the wallet exactly as the registry's table hands it back for a site. Every
// read is of the registry at the time of use, so an install, a Replace and a private window change it with no event of their own.
import { fail } from '../../broker/errors.js'
import type { CoinAsset, SignedSend, StandardCode } from '../../contracts/index.js'
import { activeFor } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { pinOfList } from '../../wallet/address-list.js'
import type { AddressListInfo } from '../../wallet/address-list.js'
import type { CoreCrypto, CryptoProvider, PlainValue } from '../../wallet/crypto.js'
import { parseTemplate, templatesCollide } from '../../wallet/key-list.js'
import type { CryptoOffer } from '../../wallet/triage.js'
import { formatsOf } from '../../standards/coins/index.js'
import { NO_DEADLINE, nested, topLevel } from '../../standards/call-context.js'
import type { AnsweredRead, CallContext } from '../../standards/call-context.js'
import type { SubsystemContext } from '../registry.js'
import { hostedChannelsOf } from '../standards/hosted-providers.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { chainContextOf } from '../standards/builtin-providers/environment.js'
import { rootOf } from './asking-place.js'
import { CRYPTO_REQUIRES } from './builtins.js'
import { createCryptoClient } from './crypto-client.js'
import { createCryptoMoney } from './crypto-money.js'
import type { CryptoMoney } from './crypto-money.js'
import type { CryptoClient } from './crypto-client.js'
import { ADDRESS_LIST_CODE, createIntegrationAddressList, declaredListCall } from './integration-address-list.js'
import { CRYPTO_RULES_CODE, createIntegrationCrypto } from './integration-crypto.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import { signedBytesOf } from './signed-bytes.js'

/** A list's description is read again after this long; a change inside it is seen at the next read. */
export const DESCRIBE_TTL_MS = 60_000
/** A list that gave no description is asked again after this long. */
export const DESCRIBE_RETRY_MS = 3_000
/** The longest the wallet waits for a list's first description. */
export const DESCRIBE_WAIT_MS = 1_500
const MAX_CHECKED = 1_024

/** Whom the browser makes a call for with no call of a site behind it, as a payment that runs on its own does: every read made to answer it is this site's, on its route and in its budget. `signal` ends it early. */
export interface OnBehalf {
  readonly onBehalfOf: string
  readonly signal: AbortSignal
}

/** One call of `code` to the host of `principal`; `serving` is the site call it is made inside or the site it is made for, absent for one the wallet makes on its own. */
export type RulesCall = (principal: string, code: string) => (fn: string, args: readonly unknown[], serving: ProviderContext | OnBehalf | undefined, answered?: (read: AnsweredRead) => void) => Promise<unknown>

export interface InstalledCryptosDeps {
  readonly entries: () => readonly IntegrationEntry[]
  /** Why Orivon turned the row off, if it did. */
  readonly revocationOf: (entry: IntegrationEntry) => string | undefined
  /** Whether the integration behind a principal is passed over now because it keeps failing. */
  readonly skipped: (principal: string) => boolean
  readonly call: RulesCall
  readonly strike: (principal: string, reason: string) => void
  /** How the list of `principal` described `code` when it was added or last updated, or undefined when nothing was pinned. */
  readonly pinnedList: (principal: string, code: string) => string | undefined
  /** Told the answer of each signature of `code` its Crypto named a transaction, with the call it was made in. */
  readonly finished?: (code: string, result: PlainValue, serving: ProviderContext) => void
  /** The site the call `serving` serves, for what the Crypto is asked about that call once it is over: those reads are the site's, on its route. */
  readonly siteOf?: (serving: ProviderContext) => string | undefined
  /** The hash of the files the integration of `principal` runs from: what it spelled is remembered for those files alone. Left out, its declaration's hash stands for them. */
  readonly bundleOf?: (principal: string) => string | undefined
  readonly now?: () => number
}

/** What a read of the lists is for: a call that needs the lists of one code reads those alone, and may wait for the first read of each that is still on its way. */
export interface ListsWanted {
  /** Only the lists of this code are read (and waited for); left out, every installed list is. */
  readonly code?: string
  /** A list whose first read has not ended is waited for until it does, as far as that read's own deadline: the answer of a list still starting is not taken for none. */
  readonly settled?: boolean
  /** No list is read, so no host starts for one: for a caller that decides on the Accounts and the Cryptos alone. */
  readonly none?: boolean
}

export interface InstalledCryptos {
  /** The registry's rows as the wallet reads them: an installed Crypto that cannot answer now is idle, and the built-in beside it is on. */
  readonly effective: (entries: readonly IntegrationEntry[]) => readonly IntegrationEntry[]
  /** The offers of the installed Cryptos and the installed Address lists the triage matches to their rows. */
  readonly offers: (wanted?: ListsWanted) => Promise<{ readonly cryptos: readonly CryptoOffer[], readonly lists: readonly AddressListInfo[] }>
  /** The installed Crypto that answers `code` for the call `serving`, or undefined when the built-in answers. */
  readonly cryptoFor: (code: StandardCode, builtin: Pick<CoreCrypto, 'addressFromKey'>, serving: ProviderContext) => CryptoProvider | undefined
  /** The Crypto of an installed row that is not the active one yet, answering on the wallet's own behalf: what Replace holds it to before it asks. */
  readonly candidate: (row: IntegrationEntry, builtin: Pick<CoreCrypto, 'addressFromKey'>) => CryptoProvider | undefined
  /** The installed Crypto that answers `code` for the call `serving`, as the one provider of the crypto codes asks it (`crypto-client.ts`), or undefined when none is active. */
  readonly clientFor: (code: StandardCode, serving: ProviderContext) => CryptoClient | undefined
  /** The money of the active installed Crypto of the code, asked inside the call `serving` serves or for the site it names, or on the wallet's own behalf without one; undefined with none. */
  readonly moneyFor: (code: StandardCode, serving?: ProviderContext | OnBehalf) => CryptoMoney | undefined
  /** What can be held and paid with the coins of the active installed Cryptos, as their declarations list it, in the order of the codes. */
  readonly assets: () => readonly CoinAsset[]
  /** Where the active installed Crypto of the code says its signed transactions go; empty with none. */
  readonly sends: (code: string) => readonly SignedSend[]
  /** `moneyFor` for a Crypto that holds and pays something (its declaration lists `assets`): what numbers the place of a transaction. Undefined for a coin that has none. */
  readonly placesFor: (code: StandardCode, serving?: ProviderContext | OnBehalf) => CryptoMoney | undefined
  /** The name of the installed Crypto that answers `code` now, or undefined when none is active. */
  readonly nameOf: (code: StandardCode) => string | undefined
  /** The same of a row that may not be the active one yet, asked on the wallet's own behalf. */
  readonly clientCandidate: (row: IntegrationEntry) => CryptoClient | undefined
  /** What spells a key of `code` for the wallet's own views, the active installed Crypto asked on the wallet's own behalf; undefined with none that may answer now. */
  readonly speller: (code: string) => Pick<CryptoClient, 'addressFromKey'> | undefined
  /** Calls `listener` when a list's description changes after the wallet read it. Returns the removal. */
  readonly onChange: (listener: () => void) => () => void
}

interface Described {
  readonly hash: string | undefined
  value: AddressListInfo | undefined
  at: number
  pending: Promise<void> | undefined
  /** The first read of the list has ended, with a description or without. */
  firstEnded: boolean
}

const isInstalled = (entry: IntegrationEntry, type: 'crypto' | 'address-list'): boolean => !entry.builtIn && entry.type === type && entry.principal !== undefined

export function createInstalledCryptos (deps: InstalledCryptosDeps): InstalledCryptos {
  const now = deps.now ?? Date.now
  const described = new Map<string, Described>()
  const checked = new Map<string, Set<string>>()
  const spelled = new Map<string, Map<string, string>>()
  /** The addresses one version of a Crypto already spelled, so each key is asked once. */
  const spelledBy = (kept: string): Map<string, string> => {
    let held = spelled.get(kept)
    if (held === undefined) {
      if (spelled.size >= MAX_CHECKED) spelled.delete(spelled.keys().next().value as string)
      spelled.set(kept, held = new Map())
    }
    return held
  }
  const clientOf = (row: IntegrationEntry, serving: ProviderContext | undefined, remembers = true): CryptoClient | undefined => {
    const { principal } = row
    if (principal === undefined || !Object.hasOwn(CRYPTO_REQUIRES, row.key)) return undefined
    const call = deps.call(principal, CRYPTO_RULES_CODE)
    const site = serving === undefined ? undefined : deps.siteOf?.(serving)
    const over = site === undefined ? undefined : { onBehalfOf: site, signal: new AbortController().signal }
    return createCryptoClient({
      code: row.key,
      by: { id: row.id, name: row.name },
      requires: CRYPTO_REQUIRES[row.key] as CryptoOffer['requires'],
      ...(remembers ? { spelled: spelledBy(`${principal}\n${deps.bundleOf?.(principal) ?? row.declarationHash ?? ''}`) } : {}),
      call: async (fn, args) => await call(fn, args, serving),
      callAfter: async (fn, args) => await call(fn, args, over),
      ...(serving === undefined || deps.finished === undefined ? {} : { finished: (result: PlainValue) => { deps.finished?.(row.key, result, serving) } }),
      strike: (reason) => { deps.strike(principal, reason) }
    })
  }
  const listeners = new Set<() => void>()
  const changed = (): void => { for (const listener of [...listeners]) listener() }

  /** Whether the row, an installed Crypto, may answer now. */
  const usable = (row: IntegrationEntry): boolean => row.state !== 'off' && row.principal !== undefined && deps.revocationOf(row) === undefined && !deps.skipped(row.principal)

  function effective (entries: readonly IntegrationEntry[]): readonly IntegrationEntry[] {
    const handedBack = new Map<string, IntegrationEntry>()
    for (const code of Object.keys(CRYPTO_REQUIRES)) {
      const active = activeFor(entries, 'crypto', code)
      if (active === undefined || active.builtIn || usable(active)) continue
      const beside = entries.find((row) => row.builtIn && row.type === 'crypto' && row.key === code && row.state !== 'off')
      if (beside === undefined) continue
      handedBack.set(`${active.id}\n${active.key}`, { ...active, state: 'idle' })
      handedBack.set(`${beside.id}\n${beside.key}`, { ...beside, state: 'on' })
    }
    return handedBack.size === 0 ? entries : entries.map((row) => handedBack.get(`${row.id}\n${row.key}`) ?? row)
  }

  function describedBy (row: IntegrationEntry, settled: boolean): Promise<AddressListInfo | undefined> {
    const code = row.key
    const { principal } = row
    if (principal === undefined || !Object.hasOwn(CRYPTO_REQUIRES, code)) return Promise.resolve(undefined)
    const key = `${row.id}\n${code}`
    const held = described.get(key)
    const state: Described = held !== undefined && held.hash === row.declarationHash ? held : { hash: row.declarationHash, value: undefined, at: Number.NEGATIVE_INFINITY, pending: undefined, firstEnded: false }
    described.set(key, state)
    const list = createIntegrationAddressList({
      id: row.id,
      code,
      label: row.name,
      formats: formatsOf(code),
      call: declaredListCall(row.declaration) ?? (async (fn, args) => await deps.call(principal, ADDRESS_LIST_CODE)(fn, args, undefined)),
      strike: (reason) => { deps.strike(principal, reason) }
    })
    const read = (): Promise<void> => {
      state.pending ??= list.describe().then(
        (answer) => {
          // The list the person added is the one that described itself so then; a new description comes through an update, which tests it again.
          const pinned = deps.pinnedList(principal, code)
          const value = answer !== undefined && pinned !== pinOfList(answer) ? undefined : answer
          if (answer !== undefined && value === undefined) deps.strike(principal, 'described a template other than the one it was added with')
          const before = JSON.stringify(state.value)
          state.value = value
          state.at = now()
          if (JSON.stringify(value) !== before) changed()
        },
        () => { state.at = now() }
      ).finally(() => { state.pending = undefined; state.firstEnded = true })
      return state.pending
    }
    const age = now() - state.at
    // A call that needs this list waits for its first read to end, whatever the wait of `late` below: the read has a deadline of its own.
    if (settled && !state.firstEnded) return read().then(() => state.value)
    if (state.at === Number.NEGATIVE_INFINITY) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(() => { state.at = now(); resolve() }, DESCRIBE_WAIT_MS)
        timer.unref()
      })
      return Promise.race([read(), late]).finally(() => { clearTimeout(timer) }).then(() => state.value)
    }
    if (age >= (state.value === undefined ? DESCRIBE_RETRY_MS : DESCRIBE_TTL_MS)) void read() // orivon:floating-ok -- read handles both outcomes of the call
    return Promise.resolve(state.value)
  }

  /** The lists of the installed rows that are on, in the registry's order, without one whose addresses could collide with a list already offered. */
  async function listsOf (entries: readonly IntegrationEntry[], wanted: ListsWanted): Promise<AddressListInfo[]> {
    const rows = entries.filter((row) => isInstalled(row, 'address-list') && (wanted.code === undefined || row.key === wanted.code) && row.state === 'on' && deps.revocationOf(row) === undefined && row.principal !== undefined && !deps.skipped(row.principal))
    const found = await Promise.all(rows.map(async (row) => await describedBy(row, wanted.settled === true)))
    const accepted: AddressListInfo[] = []
    for (const list of found) {
      if (list === undefined) continue
      const template = list.kind === 'derivation' ? parseTemplate(list.pathTemplate) : null
      const clash = template !== null && accepted.some((other) => {
        const otherTemplate = other.code === list.code && other.kind === 'derivation' ? parseTemplate(other.pathTemplate) : null
        return otherTemplate !== null && templatesCollide(template, otherTemplate)
      })
      if (clash) continue
      accepted.push(list)
    }
    return accepted
  }

  const moneyFor = (code: StandardCode, serving?: ProviderContext | OnBehalf): CryptoMoney | undefined => {
    const row = activeFor(effective(deps.entries()), 'crypto', code)
    if (row === undefined || row.builtIn || row.principal === undefined || !Object.hasOwn(CRYPTO_REQUIRES, code)) return undefined
    const { principal } = row
    const call = deps.call(principal, CRYPTO_RULES_CODE)
    return createCryptoMoney({
      code,
      by: { id: row.id, name: row.name },
      requires: CRYPTO_REQUIRES[code] as CryptoOffer['requires'],
      call: async (fn, args, read) => await call(fn, args, serving, read),
      strike: (reason) => { deps.strike(principal, reason) }
    })
  }

  return {
    effective,
    async offers (wanted = {}) {
      const entries = effective(deps.entries())
      const cryptos = entries.flatMap((row): CryptoOffer[] => isInstalled(row, 'crypto') && row.state !== 'off' && Object.hasOwn(CRYPTO_REQUIRES, row.key)
        ? [{ id: row.id, code: row.key, requires: CRYPTO_REQUIRES[row.key] as CryptoOffer['requires'] }]
        : [])
      return { cryptos, lists: wanted.none === true ? [] : await listsOf(entries, wanted) }
    },
    cryptoFor (code, builtin, serving) {
      const entries = effective(deps.entries())
      const row = activeFor(entries, 'crypto', code)
      if (row === undefined || row.builtIn || row.principal === undefined || !Object.hasOwn(CRYPTO_REQUIRES, code)) return undefined
      const { principal } = row
      const call = deps.call(principal, CRYPTO_RULES_CODE)
      const kept = `${principal}\n${row.declarationHash ?? ''}`
      const verified = checked.get(kept) ?? new Set<string>()
      if (!checked.has(kept)) {
        if (checked.size >= MAX_CHECKED) checked.delete(checked.keys().next().value as string)
        checked.set(kept, verified)
      }
      return createIntegrationCrypto({
        code,
        by: { id: row.id, name: row.name },
        requires: CRYPTO_REQUIRES[code] as CryptoOffer['requires'],
        builtin,
        verified,
        call: async (fn, args) => await call(fn, args, serving),
        strike: (reason) => { deps.strike(principal, reason) }
      })
    },
    candidate (row, builtin) {
      const { principal } = row
      if (!isInstalled(row, 'crypto') || principal === undefined || !Object.hasOwn(CRYPTO_REQUIRES, row.key)) return undefined
      const code = row.key
      const call = deps.call(principal, CRYPTO_RULES_CODE)
      return createIntegrationCrypto({ code, by: { id: row.id, name: row.name }, requires: CRYPTO_REQUIRES[code] as CryptoOffer['requires'], builtin, call: async (fn, args) => await call(fn, args, undefined), strike: (reason) => { deps.strike(principal, reason) } })
    },
    clientFor (code, serving) {
      const row = activeFor(effective(deps.entries()), 'crypto', code)
      return row === undefined || row.builtIn ? undefined : clientOf(row, serving)
    },
    moneyFor,
    placesFor (code, serving) {
      const declaration = activeFor(effective(deps.entries()), 'crypto', code)?.declaration
      return declaration?.type === 'crypto' && (declaration.assets?.length ?? 0) > 0 ? moneyFor(code, serving) : undefined
    },
    assets () {
      const entries = effective(deps.entries())
      return Object.keys(CRYPTO_REQUIRES).flatMap((code) => {
        const row = activeFor(entries, 'crypto', code)
        if (row === undefined || row.builtIn || !usable(row) || row.declaration?.type !== 'crypto') return []
        return (row.declaration.assets ?? []).filter((asset) => asset.code === code)
      })
    },
    sends (code) {
      const row = activeFor(effective(deps.entries()), 'crypto', code)
      if (row === undefined || row.builtIn || deps.revocationOf(row) !== undefined || row.declaration?.type !== 'crypto') return []
      return (row.declaration.sends ?? []).filter((each) => each.code === code)
    },
    nameOf (code) {
      const row = activeFor(effective(deps.entries()), 'crypto', code)
      return row === undefined || row.builtIn ? undefined : row.name
    },
    speller (code) {
      const row = activeFor(effective(deps.entries()), 'crypto', code)
      return row === undefined || row.builtIn || !usable(row) ? undefined : clientOf(row, undefined)
    },
    clientCandidate (row) {
      // With no address remembered: this is asked to compare spellings, and what was spelled before an update is not what the files in place spell.
      return isInstalled(row, 'crypto') ? clientOf(row, undefined, false) : undefined
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}

/**
 * The context the wallet's call of an installed Crypto or Address list is made in, inside the call `serving` serves for `parties`: the wallet is the caller, in the chain `parties` is in, on
 * the site it serves, with `deadlineMs` at most to answer. Throws `limit` or `timeout` when no call can be made inside it.
 */
export function walletCallInside (parties: ServedParties, serving: { readonly depth: number, readonly deadlineAt: number }, started: number, deadlineMs: number | undefined): CallContext {
  const next = nested(chainContextOf(parties, rootOf(parties), serving), WALLET_PRINCIPAL, started)
  if (!next.ok) throw fail(next.code, 'the call cannot be made inside this one')
  return { ...next.context, deadlineAt: Math.min(next.context.deadlineAt, deadlineMs === undefined ? NO_DEADLINE : started + deadlineMs) }
}

/**
 * One call of `code` to the host of `principal`, through the channel of its host: the answer is held to the module's shape, and a call made inside a site's call serves that site.
 * The function's own deadline is counted from the host being ready: a host that is not running is started first, and that start has its own bound (the document's preload reporting ready,
 * then the window the channel gives the document to provide), so a cold start never takes the time the function was given. A call made inside a site's call still ends with it.
 */
export async function callHost (ctx: SubsystemContext, principal: string, code: string, fn: string, args: readonly unknown[], asked: ProviderContext | OnBehalf | undefined, answered?: (read: AnsweredRead) => void): Promise<unknown> {
  const { standards } = ctx
  const channels = standards === undefined ? undefined : hostedChannelsOf(standards)
  const spec = standards?.view.lookup(code)?.functions[fn]
  if (standards === undefined || channels === undefined || spec === undefined) throw fail('unavailable', 'no provider can answer this call now')
  const behalf = asked !== undefined && 'onBehalfOf' in asked ? asked : undefined
  const serving = behalf === undefined ? asked as ProviderContext | undefined : undefined
  const parties = serving === undefined ? undefined : standards.router.partiesOf(serving)
  if (serving !== undefined && parties === undefined) throw fail('unavailable', 'the call is not one the browser made')
  const channel = await channels.channelFor(principal)
  const started = Date.now()
  let serves: CallContext
  let signal: AbortSignal
  if (serving === undefined || parties === undefined) {
    serves = topLevel(WALLET_PRINCIPAL, started, spec.deadlineMs, behalf?.onBehalfOf)
    signal = behalf?.signal ?? new AbortController().signal
  } else {
    serves = walletCallInside(parties, serving, started, spec.deadlineMs)
    signal = serving.signal
  }
  // Only the reads of a chain node the host asked for itself, one level down: what a node reads to answer them is not the host's read.
  if (answered !== undefined) {
    const own = serves.depth + 1
    serves = { ...serves, answered: (read) => { if (read.depth === own && standards.view.lookup(read.code)?.nodeKind === 'chain') answered(read) } }
  }
  const value = await channel.call({ code, fn, args, depth: serves.depth, deadlineAt: serves.deadlineAt, signal, serves })
  if (!standards.view.checkResult(code, fn, value).ok) {
    ctx.integrationHost?.lifetime.strike(principal, 'malformed', `${fn} answered something that is not the shape the standard defines`)
    throw fail('unavailable', 'the answer did not have the shape the standard defines')
  }
  return value
}

const made = new WeakMap<object, InstalledCryptos>()

/** The one set of installed Cryptos and Address lists of this process, made the first time the wallet asks. Throws when the standards have not started. */
export function installedCryptosOf (ctx: SubsystemContext): InstalledCryptos {
  const have = made.get(ctx)
  if (have !== undefined) return have
  const { standards, integrations } = ctx
  if (standards === undefined || integrations === undefined) throw new Error('the standards have not started')
  const cryptos = createInstalledCryptos({
    entries: () => integrations.entries(),
    revocationOf: (entry) => integrations.revocationOf(entry),
    skipped: (principal) => ctx.integrationHost?.lifetime.skipped(principal) === true,
    call: (principal, code) => async (fn, args, serving, answered) => await callHost(ctx, principal, code, fn, args, serving, answered),
    strike: (principal, reason) => { ctx.integrationHost?.lifetime.strike(principal, 'malformed', reason) },
    pinnedList: (principal, code) => integrations.grants.get(principal)?.listPins?.[code],
    finished: (code, result, serving) => { signedBytesOf(ctx).finished(code, result, standards.router.partiesOf(serving)) },
    siteOf: (serving) => {
      const parties = standards.router.partiesOf(serving)
      return parties === undefined ? undefined : rootOf(parties)
    },
    bundleOf: (principal) => integrations.grants.get(principal)?.bundleHash
  })
  made.set(ctx, cryptos)
  return cryptos
}
