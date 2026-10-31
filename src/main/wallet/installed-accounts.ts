// The Accounts the person installed, as the wallet lists them: one for each row of the registry that is an Account, switched on and not
// turned off by Orivon, each answering through `ACCOUNT_0_1` over the channel of its own host. The list is read from the registry at each
// use, so an install, a removal and a private window (whose registry holds only the copies the person allowed there) change it with no
// event of its own. A host is started when the wallet first lists an Account, and a slow or silent one cannot hold the wallet: its list is
// waited for a few seconds and then the last answer stands.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { AccountProvider, AccountSummary } from '../../wallet/account.js'
import type { SubsystemContext } from '../registry.js'
import type { ProviderContext } from '../standards/standard-router.js'
import { isVaultDescriptor } from '../passwords/vault-account.js'
import type { VaultAccountRef } from '../passwords/passwords-provider.js'
import { ACCOUNT_CODE, createIntegrationAccount } from './integration-account.js'
import type { AccountCall } from './integration-account.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import type { AccountSource } from './wallet-service.js'

/** An Account's list is read again after this long; a change inside it is seen at the next read. */
export const LIST_TTL_MS = 3_000
/** The longest the wallet waits for an Account to list its accounts. */
export const LIST_WAIT_MS = 5_000

export interface InstalledAccountsDeps {
  readonly entries: () => readonly IntegrationEntry[]
  /** Why Orivon turned the row off, if it did. */
  readonly revocationOf: (entry: IntegrationEntry) => string | undefined
  /** Makes a call of `ACCOUNT_0_1` to the integration behind `principal`. */
  readonly callFor: (principal: string) => AccountCall
  readonly strike: (principal: string, reason: string) => void
  readonly now?: () => number
}

export interface InstalledAccounts {
  /** An Account for each row that is one and is on. */
  readonly sources: () => readonly AccountSource[]
  /** The accounts of the installed Accounts that hold saved logins, each with the operation they answer. */
  readonly vaults: () => Promise<readonly VaultAccountRef[]>
}

interface Kept {
  readonly hash: string | undefined
  readonly provider: AccountProvider
}

/** The list of `provider`, read again after `LIST_TTL_MS` and never waited for past `LIST_WAIT_MS`; the last answer stands for one that does not come. */
function listed (provider: AccountProvider, now: () => number): AccountProvider['accountList'] {
  let last: { readonly at: number, readonly value: readonly AccountSummary[] } | undefined
  let pending: Promise<readonly AccountSummary[] | undefined> | undefined
  return async () => {
    if (last !== undefined && now() - last.at < LIST_TTL_MS) return last.value
    if (pending === undefined) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<undefined>((resolve) => {
        timer = setTimeout(resolve, LIST_WAIT_MS, undefined)
        timer.unref()
      })
      const asking = provider.accountList().catch((): undefined => undefined)
      pending = Promise.race([asking, late]).finally(() => { clearTimeout(timer); pending = undefined })
      // A late answer is still the newest one.
      void asking.then((value) => { if (value !== undefined) last = { at: now(), value } })
    }
    const fresh = await pending
    if (fresh !== undefined) last = { at: now(), value: fresh }
    return last?.value ?? []
  }
}

export function createInstalledAccounts (deps: InstalledAccountsDeps): InstalledAccounts {
  const now = deps.now ?? Date.now
  const kept = new Map<string, Kept>()

  function rowOf (entryId: string): IntegrationEntry | undefined {
    const row = deps.entries().find((entry) => entry.id === entryId && entry.type === 'account' && !entry.builtIn)
    return row === undefined || deps.revocationOf(row) !== undefined ? undefined : row
  }

  function providerFor (row: IntegrationEntry, principal: string): AccountProvider {
    const held = kept.get(principal)
    if (held !== undefined && held.hash === row.declarationHash) return held.provider
    const made = createIntegrationAccount({ entry: () => rowOf(row.id), call: deps.callFor(principal), strike: (reason) => { deps.strike(principal, reason) } })
    const provider: AccountProvider = { ...made, accountList: listed(made, now) }
    kept.set(principal, { hash: row.declarationHash, provider })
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
    for (const principal of [...kept.keys()]) if (!live.some((row) => row.principal === principal)) kept.delete(principal)
    return found
  }

  return {
    sources,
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
    callFor: (principal) => async (fn, args, scope) => {
      const parent = scope?.serving as ProviderContext | undefined
      return await standards.router.callInternal(WALLET_PRINCIPAL, ACCOUNT_CODE, fn, args, { provider: principal, ...(parent === undefined ? {} : { parent, signal: parent.signal }) })
    },
    strike: (principal, reason) => { ctx.integrationHost?.lifetime.strike(principal, 'malformed', reason) }
  })
  made.set(ctx, accounts)
  return accounts
}
