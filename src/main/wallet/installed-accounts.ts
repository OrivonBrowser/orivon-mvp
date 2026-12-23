// The Accounts the person installed, as the wallet lists them: one for each row of the registry that is an Account, switched on and not
// turned off by Orivon, each answering through `ACCOUNT_0_1` over the channel of its own host. The list is read from the registry at each
// use, so an install, a removal and a private window (whose registry holds only the copies the person allowed there) change it with no
// event of its own. A host is started when the wallet first lists an Account, and a slow or silent one cannot hold the wallet: its first list
// is waited for briefly, a held list is given at once, and a change in a list is announced (`onChange`) so the wallet follows it. A first list that
// comes in after the wait is such a change: a question a site's wallet code has open is changed to offer the Account (`../consent/code-grant-follow.ts`).
// A first list that fails is read again, a bounded number of times, but only while such a question follows (`follow`): nothing else is waiting for it.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { AccountProvider, AccountSummary, CallScope } from '../../wallet/account.js'
import type { SubsystemContext } from '../registry.js'
import type { ProviderContext } from '../standards/standard-router.js'
import type { StandardRouter } from '../standards/router-types.js'
import { STRIKE_LIMIT } from '../../integrations/strikes.js'
import { isVaultDescriptor } from '../passwords/vault-account.js'
import type { VaultAccountRef } from '../passwords/passwords-provider.js'
import { accountKeyPinsOf, scopedPins } from './account-key-pins.js'
import type { AccountKeyPins } from './account-key-pins.js'
import { ACCOUNT_CODE, createIntegrationAccount } from './integration-account.js'
import type { AccountCall } from './integration-account.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import type { AccountSource } from './wallet-service.js'
import { ONE_CRYPTO_PATH } from './one-path.js'

/** An Account's list is read again after this long; a change inside it is seen at the next read. */
export const LIST_TTL_MS = 3_000
/** The longest the wallet waits for an Account's first list of its accounts: less than the wallet's part of a question may take (`OFFER_WAIT_MS` in `../consent/code-grant-prompt.ts`). */
export const LIST_WAIT_MS = 1_500
/**
 * How many more times a first list that failed is read while a question follows, a pause of `LIST_TTL_MS` before each. A read that runs to its deadline is a strike against the
 * Account, and `STRIKE_LIMIT` of them (`../../integrations/strikes.ts`) make it failing, so no more is read once the reads that ran out of time are one short of that: a host that
 * is slow to start fails at once and is read again, one that keeps running out of time is left alone.
 */
export const MAX_REREADS = 2

export interface InstalledAccountsDeps {
  readonly entries: () => readonly IntegrationEntry[]
  /** Why Orivon turned the row off, if it did. */
  readonly revocationOf: (entry: IntegrationEntry) => string | undefined
  /** Makes a call of `ACCOUNT_0_1` to the integration behind `principal`. */
  readonly callFor: (principal: string) => AccountCall
  readonly strike: (principal: string, reason: string) => void
  /** The first key each Account answered, held across a new provider for it and across runs. Without it each provider holds its own, in memory. */
  readonly pins?: AccountKeyPins
  readonly now?: () => number
  /** Where a line goes that says why an Account was read again, or why it was left out of a question; the report that the person sends has it. */
  readonly log?: (line: string) => void
}

export interface InstalledAccounts {
  /** An Account for each row that is one and is on. */
  readonly sources: () => readonly AccountSource[]
  /** The accounts of the installed Accounts that hold saved logins, each with the operation they answer. */
  readonly vaults: () => Promise<readonly VaultAccountRef[]>
  /** Calls `listener` when an Account's list of accounts changes, a late first answer included: the wallet follows it. Returns the removal. It never asks an Account anything, however long it stays. */
  readonly onChange: (listener: () => void) => () => void
  /**
   * `onChange` for a question that is open and offers the Accounts: while one is registered, an Account whose first list failed is read again (at most `MAX_REREADS` times, `LIST_TTL_MS` apart, for
   * the whole of them), so the question gains the Account when a read answers. Removing the last ends the reading.
   */
  readonly follow: (listener: () => void) => () => void
  /** The lists held are read again at their next use, whatever their age: an Account's own page may have just changed them. */
  readonly refresh: () => void
  /** Resolves once each Account that is on has answered its first list or its wait for it (`LIST_WAIT_MS`) ended, so a host still starting has had its say. Never rejects, and asks nothing of an Account already read. */
  readonly settled: () => Promise<void>
  /** Resolves once the first list of each Account whose first read is on its way has ended, as far as that read's own deadline; at once for an Account already read or not being read. Never rejects. */
  readonly firstReadsEnd: () => Promise<void>
  /** Whether the first list of an Account that is on is being read now. */
  readonly firstReadsOnTheirWay: () => boolean
  /** `firstReadsEnd` for the first reads of Accounts whose first read has never failed: one that failed once, in time or not, is not waited for again. Never rejects. */
  readonly coldReadsEnd: () => Promise<void>
  /** `firstReadsOnTheirWay` for an Account whose first read has never failed. */
  readonly coldReadsOnTheirWay: () => boolean
}

interface Kept {
  readonly hash: string | undefined
  readonly provider: AccountProvider
  /** Resolves when the first read of the list that is on its way ends; at once when the list is held or none is on its way. */
  readonly firstRead: () => Promise<void>
  /** Whether the first read of the list is on its way. */
  readonly firstOnItsWay: () => boolean
  /** `firstRead`, for a list whose first read has never failed. */
  readonly coldRead: () => Promise<void>
  /** `firstOnItsWay`, for a list whose first read has never failed. */
  readonly coldOnItsWay: () => boolean
  /** The list of `provider` is read again at its next use. */
  readonly refresh: () => void
  /** A question began to follow: a first list that failed meanwhile is read again. */
  readonly watch: () => void
  /** No question follows: no read is waited for and the count of re-reads starts over. */
  readonly unwatch: () => void
  /** The Account is off, gone or replaced: nothing is read again for it, whatever follows. */
  readonly retire: () => void
}

/** What `listed` gives for one Account. */
interface Listed extends Pick<Kept, 'refresh' | 'watch' | 'unwatch' | 'retire' | 'firstRead' | 'firstOnItsWay' | 'coldRead' | 'coldOnItsWay'> {
  readonly list: AccountProvider['accountList']
}

/** Whether a call failed by running to its deadline, as the router says it (`timeout`), which counts against the Account. */
const ranOut = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'timeout'

const reasonOf = (error: unknown): string => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return typeof code === 'string' ? code : error instanceof Error ? error.message.slice(0, 80) : 'no reason given'
}

/** What tells the signature of a list apart from another: the accounts there and whether each can be used now. */
const signatureOf = (list: readonly AccountSummary[]): string => list.map((summary) => `${summary.id}:${summary.state}`).join('\n')

/**
 * The list of `provider`. An answer that is held is given at once and read again in the background once it is `LIST_TTL_MS` old; a
 * read that fails keeps it. With no answer yet the first read is waited for `LIST_WAIT_MS` at most, and a read that did not come in
 * time or failed is remembered for `LIST_TTL_MS`, so a silent Account costs one wait and not one for every call. A late answer is
 * still the newest one, and `changed` is told when it differs from the list before it. `refresh` makes the list held count as old.
 * While `following` says a question is open, a first read that failed is read again `LIST_TTL_MS` later, `MAX_REREADS` times at most (fewer when
 * the reads keep running out of time), by a timer of its own, since nothing else calls for the list while the question waits. `watch` starts that for a failure that came before the question
 * did, `unwatch` ends it.
 */
function listed (provider: AccountProvider, now: () => number, changed: () => void, following: () => boolean, log: (line: string) => void): Listed {
  let last: { readonly at: number, readonly value: readonly AccountSummary[] } | undefined
  let failedAt: number | undefined
  /** A first read of this list has failed: a question never waits for its first read again, since a host that hung or failed once would hold every question to its deadline. */
  let failedBefore = false
  let pending: Promise<void> | undefined
  let rereads = 0
  /** The reads that ran to their deadline, which the router counts against the Account. */
  let missed = 0
  let rereadAt: ReturnType<typeof setTimeout> | undefined
  let retired = false
  /** What is held now, which the read in flight may have changed while a caller waited. */
  const held = (): readonly AccountSummary[] => last?.value ?? []

  const rest = (): void => {
    clearTimeout(rereadAt)
    rereadAt = undefined
    rereads = 0
  }
  /** Reads a first list that failed again after a pause, unless a question no longer follows, a read is on its way, or the reads allowed for it (`MAX_REREADS`, fewer once it keeps running out of time) have been made. */
  const reread = (): void => {
    if (retired || last !== undefined || rereadAt !== undefined || rereads >= MAX_REREADS || missed >= STRIKE_LIMIT - 1 || !following()) return
    rereadAt = setTimeout(() => {
      rereadAt = undefined
      // A read that is on its way (a use asked for one meanwhile) is the one to wait for; its end reads again if it fails.
      if (retired || last !== undefined || pending !== undefined || !following()) return
      rereads += 1
      log(`its first list is read again (${String(rereads)} of ${String(MAX_REREADS)}) for the question that is open`)
      void read() // orivon:floating-ok -- read handles both outcomes of the list call
    }, LIST_TTL_MS)
    rereadAt.unref()
  }

  const read = (): Promise<void> => {
    let failed = false
    pending ??= provider.accountList().then(
      (value) => {
        const before = last === undefined ? '' : signatureOf(last.value)
        last = { at: now(), value }
        failedAt = undefined
        rest()
        if (signatureOf(value) !== before) changed()
      },
      (error: unknown) => {
        failed = last === undefined
        if (last === undefined) {
          failedAt = now()
          failedBefore = true
          if (ranOut(error)) missed += 1
          log(`its first list failed: ${reasonOf(error)}${!following() ? ', and is read when a question follows' : rereads >= MAX_REREADS || missed >= STRIKE_LIMIT - 1 ? ', and is not read again' : ''}`)
        } else last = { at: now(), value: last.value }
      }
    ).finally(() => {
      pending = undefined
      if (failed) reread()
    })
    return pending
  }

  const list: AccountProvider['accountList'] = async () => {
    if (last !== undefined) {
      if (now() - last.at >= LIST_TTL_MS) void read() // orivon:floating-ok -- read handles both outcomes of the list call
      return last.value
    }
    if (failedAt !== undefined && now() - failedAt < LIST_TTL_MS) return []
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(() => { failedAt ??= now(); resolve() }, LIST_WAIT_MS)
      timer.unref()
    })
    await Promise.race([read(), late]).finally(() => { clearTimeout(timer) })
    return held()
  }
  return {
    list,
    firstRead: async () => { if (last === undefined) await pending },
    firstOnItsWay: () => last === undefined && pending !== undefined,
    coldRead: async () => { if (last === undefined && !failedBefore) await pending },
    coldOnItsWay: () => last === undefined && pending !== undefined && !failedBefore,
    refresh: () => { if (last !== undefined) last = { at: now() - LIST_TTL_MS, value: last.value } },
    watch: () => { if (last === undefined && failedAt !== undefined && pending === undefined) reread() },
    unwatch: rest,
    retire: () => { retired = true; rest() }
  }
}

/** What ends a call to an Account: the end of the call it serves, or the scope's own signal (the person's Cancel), whichever comes first. */
export function endOfCall (parent: ProviderContext | undefined, scope: CallScope | undefined): AbortSignal | undefined {
  const signals = [parent?.signal, scope?.signal].filter((each): each is AbortSignal => each !== undefined)
  return signals.length > 1 ? AbortSignal.any(signals) : signals[0]
}

/**
 * A call of `ACCOUNT_0_1` to the integration behind `principal`, made by the wallet inside the call `scope` serves: the chain the router knows (a context it handed out, or a
 * call context) and the end of that call. A scope that names a context the router does not know is refused by the router, so a caller makes its own only from one it was given.
 */
export function accountCallOf (router: Pick<StandardRouter, 'callInternal'>, principal: string): AccountCall {
  return async (fn, args, scope) => {
    const parent = scope?.serving as ProviderContext | undefined
    const signal = endOfCall(parent, scope)
    return await router.callInternal(WALLET_PRINCIPAL, ACCOUNT_CODE, fn, args, { provider: principal, ...(parent === undefined ? {} : { parent }), ...(signal === undefined ? {} : { signal }) })
  }
}

export function createInstalledAccounts (deps: InstalledAccountsDeps): InstalledAccounts {
  const now = deps.now ?? Date.now
  const kept = new Map<string, Kept>()
  const listeners = new Set<() => void>()
  const changed = (): void => { for (const listener of [...listeners]) listener() }
  /** The questions that follow the Accounts now. */
  let following = 0
  const listen = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function rowOf (entryId: string): IntegrationEntry | undefined {
    const row = deps.entries().find((entry) => entry.id === entryId && entry.type === 'account' && !entry.builtIn)
    return row === undefined || deps.revocationOf(row) !== undefined ? undefined : row
  }

  function providerFor (row: IntegrationEntry, principal: string): AccountProvider {
    const held = kept.get(principal)
    if (held !== undefined && held.hash === row.declarationHash) return held.provider
    held?.retire()
    const made = createIntegrationAccount({
      entry: () => rowOf(row.id),
      call: deps.callFor(principal),
      strike: (reason) => { deps.strike(principal, reason) },
      onePath: ONE_CRYPTO_PATH,
      ...(deps.pins === undefined ? {} : { pins: scopedPins(deps.pins, principal) })
    })
    const { list, ...parts } = listed(made, now, changed, () => following > 0, (line) => { deps.log?.(`[wallet] ${principal}: ${line}`) })
    const provider: AccountProvider = { ...made, accountList: list }
    kept.set(principal, { hash: row.declarationHash, provider, ...parts })
    return provider
  }

  function sources (): readonly AccountSource[] {
    const live = deps.entries().filter((entry) => !entry.builtIn && entry.type === 'account' && entry.principal !== undefined && entry.state === 'on' && deps.revocationOf(entry) === undefined)
    const seen = new Set<string>()
    const found: AccountSource[] = []
    for (const row of live) {
      if (row.principal === undefined || seen.has(row.id)) continue
      seen.add(row.id)
      found.push({ entryId: row.id, provider: providerFor(row, row.principal) })
    }
    for (const [principal, held] of [...kept]) {
      if (live.some((row) => row.principal === principal)) continue
      held.retire()
      kept.delete(principal)
    }
    return found
  }

  return {
    sources,
    onChange: listen,
    follow: (listener) => {
      const stop = listen(listener)
      following += 1
      if (following === 1) for (const held of kept.values()) held.watch()
      let ended = false
      return () => {
        if (ended) return
        ended = true
        stop()
        following -= 1
        if (following === 0) for (const held of kept.values()) held.unwatch()
      }
    },
    refresh: () => { for (const held of kept.values()) held.refresh() },
    settled: async () => { await Promise.allSettled(sources().map(async ({ provider }) => await provider.accountList())) },
    firstReadsEnd: async () => { sources(); await Promise.allSettled([...kept.values()].map(async (held) => await held.firstRead())) },
    firstReadsOnTheirWay: () => { sources(); return [...kept.values()].some((held) => held.firstOnItsWay()) },
    coldReadsEnd: async () => { sources(); await Promise.allSettled([...kept.values()].map(async (held) => await held.coldRead())) },
    coldReadsOnTheirWay: () => { sources(); return [...kept.values()].some((held) => held.coldOnItsWay()) },
    async vaults () {
      const refs = await Promise.all(sources().map(async ({ entryId, provider }): Promise<VaultAccountRef[]> => {
        const row = rowOf(entryId)
        const vault = row?.declaration?.type === 'account' ? row.declaration.descriptors.find(isVaultDescriptor) : undefined
        if (row === undefined || vault === undefined) return []
        const accounts = (await provider.accountList()).filter((account) => account.state === 'ready')
        return accounts.map((account): VaultAccountRef => ({ entryId, accountId: account.id, name: `${account.label} (${hostOf(row.origin)})`, scheme: vault.algorithm.scheme, provider }))
      }))
      return refs.flat()
    }
  }
}

const hostOf = (origin: string | undefined): string => origin !== undefined && URL.canParse(origin) ? new URL(origin).host : 'a site'

const made = new WeakMap<object, InstalledAccounts>()

/** The one set of installed Accounts of this process, made the first time the wallet or the password code asks and found by the other. Throws when the standards have not started. */
export function installedAccountsOf (ctx: SubsystemContext): InstalledAccounts {
  const have = made.get(ctx)
  if (have !== undefined) return have
  const { standards, integrations } = ctx
  if (standards === undefined || integrations === undefined) throw new Error('the standards have not started')
  const accounts = createInstalledAccounts({
    entries: () => integrations.entries(),
    revocationOf: (entry) => integrations.revocationOf(entry),
    callFor: (principal) => accountCallOf(standards.router, principal),
    strike: (principal, reason) => { ctx.integrationHost?.lifetime.strike(principal, 'malformed', reason) },
    pins: accountKeyPinsOf(ctx),
    log: (line) => { console.warn(line) }
  })
  made.set(ctx, accounts)
  return accounts
}
