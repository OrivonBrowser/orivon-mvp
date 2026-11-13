// Starts the built-in wallet: opens the keystore of this profile, makes the first Account when it is the first start,
// and tells the registry's health how the Account is doing. Nothing here waits for the keyring, so a start is never held
// by an unlock prompt.
import { safeStorage } from 'electron'
import { join } from 'node:path'
import type { Principal } from '../../broker/policy/principal.js'
import { sleepOrAbort } from '../../protocols/resolution/timing.js'
import type { AccountProvider } from '../../wallet/account.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { keptByNamedRecord } from '../integrations/held-principal.js'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import type { SafeStorageLike } from '../keyring/seed-store.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { createFirstLaunch } from './first-launch-account.js'
import { createAccountSpecificGrants } from './account-specific-grant.js'
import { publishAccountSpecific } from './account-specific-hook.js'
import type { AccountSpecificGrants } from './account-specific-grant.js'
import { createConnections } from './connections.js'
import type { Connections } from './connections.js'
import { accountKeyPinsOf } from './account-key-pins.js'
import { Keystore } from './keystore.js'
import { MNEMONIC_ACCOUNT_ID } from './builtins.js'
import { createMnemonicAccount } from './mnemonic-account.js'
import { createSeriesStore } from './series-store.js'
import type { SeriesStore } from './series-store.js'
import { createSignerSupervisor } from './signer-launch.js'
import type { SignerSupervisor } from './signer-supervisor.js'
import { SigningLog } from './signing-log.js'
import { createTriageStore, privateSeparateStart } from './triage-store.js'
import type { TriageStore } from './triage-store.js'
import { exposeWalletForTests, testWalletPhrase } from './test-wallet-seam.js'
import { walletHealth } from './wallet-health.js'

/** What the wallet subsystem started, for the packages that sign through it. */
export interface WalletServices {
  readonly keystore: Keystore
  /** The built-in Account, as the registry will call it. */
  readonly account: AccountProvider
  readonly signer: SignerSupervisor
  /** Memory only in a private runtime. */
  readonly signingLog: SigningLog
  /** The addresses handed out and to whom (`triage-store.ts`); memory only in a private runtime. */
  readonly triage: TriageStore
  /** How each caller came to be connected, and the codes the person switched off (`connections.ts`); memory only in a private runtime. */
  readonly connections: Connections
  /** What the integrations sites run for themselves may use of an Account (`account-specific-grant.ts`); remembered ones in a file, memory only in a private runtime. */
  readonly accountSpecific: AccountSpecificGrants
  /** The series sites asked to send and the person confirmed: kept in memory while the browser runs, and stopped when it quits. */
  readonly series: SeriesStore
}

let started: WalletServices | undefined

/** The keystore this process opened, once the wallet subsystem has started. */
export const walletKeystore = (): Keystore | undefined => started?.keystore
export const walletServices = (): WalletServices | undefined => started

export interface WalletSubsystemOptions {
  readonly storage?: () => SafeStorageLike
  readonly testPhrase?: () => string | undefined
  readonly signer?: () => SignerSupervisor
}

export function createWalletSubsystem (options: WalletSubsystemOptions = {}): Subsystem {
  return {
    name: 'wallet',
    // A series that is going on sends nothing more once the browser is quitting: the person confirmed it for this run, and a restart forgets it.
    beforeQuit: async () => { started?.series.stopAll() },
    afterReady: (ctx: SubsystemContext) => {
      const dir = join(ctx.app.getPath('userData'), 'wallet')
      // The keys installed Accounts answered first are dropped with the Account itself, whether or not the wallet asks one this run.
      accountKeyPinsOf(ctx)
      const borrowedFrom = ctx.privateSession ? ctx.privateKeystore : undefined
      const keystore = new Keystore({
        dir,
        storage: options.storage?.() ?? devPasswordStorage() ?? safeStorage,
        privateSession: ctx.privateSession,
        noteProblem: (problem) => { noteProblem({ area: 'wallet', ...problem }) },
        ...(borrowedFrom === undefined ? {} : { borrowedFrom })
      })
      const signer = (options.signer ?? createSignerSupervisor)()
      const account = createMnemonicAccount({
        keystore,
        signer,
        privateSession: ctx.privateSession,
        allowedInPrivate: () => ctx.integrations?.entries().some((entry) => entry.id === MNEMONIC_ACCOUNT_ID) ?? false
      })
      const triage = createTriageStore(ctx.privateSession ? { separateFrom: privateSeparateStart() } : { dir })
      // A forget written down while the grants file could not be used spares what a record this build cannot read holds, as the registry says when the forget is made.
      const keeps = (principal: string): boolean => ctx.integrations !== undefined && keptByNamedRecord(ctx.integrations, principal as Principal)
      const series = createSeriesStore({ now: Date.now, sleep: sleepOrAbort, log: (line) => { console.warn(line) } })
      started = { keystore, account, signer, series, signingLog: new SigningLog(ctx.privateSession ? {} : { dir }), triage, connections: createConnections({ ...(ctx.privateSession ? {} : { dir }), triage, noteProblem: (problem) => { noteProblem({ area: 'wallet', ...problem }) } }), accountSpecific: createAccountSpecificGrants(ctx.privateSession ? null : join(ctx.app.getPath('userData'), 'integrations', 'account-specific.json'), { noteProblem: (problem) => { noteProblem({ area: 'wallet', ...problem }) }, keeps }) }
      publishAccountSpecific(started.accountSpecific)
      const first = createFirstLaunch({ keystore, privateSession: ctx.privateSession, testPhrase: options.testPhrase ?? testWalletPhrase })
      walletHealth.publish(() => {
        const blocked = keystore.blocked()
        return { outcome: first.outcome(), accounts: keystore.list(), kept: keystore.unusableCount(), ...(blocked === undefined ? {} : { blocked: blocked.cause, copied: blocked.copy !== undefined }) }
      })
      keystore.onChange(walletHealth.changed)
      exposeWalletForTests(keystore, first.outcome, { account, signer })
      first.run()
        .then(walletHealth.changed)
        .catch((error: unknown) => { console.error('[wallet] the first start failed:', error) })
    }
  }
}

export const walletSubsystem: Subsystem = createWalletSubsystem()
