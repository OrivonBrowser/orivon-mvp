// Starts the wallet's own stores: the addresses handed out and to whom, how each caller came to be connected, what integrations' sites may use of an Account, the signing log, and
// the series a person confirmed. The wallet keeps no key and no phrase: an Account is an integration, and the phrases of the one the build lists are its own.
import type { Principal } from '../../broker/policy/principal.js'
import { sleepOrAbort } from '../../protocols/resolution/timing.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { keptByNamedRecord } from '../integrations/held-principal.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { accountSpecificFileOf, createAccountSpecificGrants } from './account-specific-grant.js'
import { publishAccountSpecific } from './account-specific-hook.js'
import type { AccountSpecificGrants } from './account-specific-grant.js'
import { createConnections, walletDirOf } from './connections.js'
import type { Connections } from './connections.js'
import { MAX_KEYS_PER_SITE, SITE_KEYS_FILE, accountKeyPinsOf, createAccountKeyPins } from './account-key-pins.js'
import type { AccountKeyPins } from './account-key-pins.js'
import { createSeriesStore } from './series-store.js'
import type { SeriesStore } from './series-store.js'
import { SigningLog } from './signing-log.js'
import { createTriageStore, privateSeparateStart } from './triage-store.js'
import type { TriageStore } from './triage-store.js'

/** What the wallet subsystem started, for the packages that sign through it. */
export interface WalletServices {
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
  /** The keys read for sites' own programs, held apart from the Accounts' so that one site cannot fill what the rest need; dropped with the site's grant. Memory only in a private runtime. */
  readonly siteKeys: AccountKeyPins
}

let started: WalletServices | undefined

export const walletServices = (): WalletServices | undefined => started

export function createWalletSubsystem (): Subsystem {
  return {
    name: 'wallet',
    // A series that is going on sends nothing more once the browser is quitting: the person confirmed it for this run, and a restart forgets it.
    beforeQuit: async () => { started?.series.stopAll() },
    afterReady: (ctx: SubsystemContext) => {
      const dir = walletDirOf(ctx.app.getPath('userData'))
      // The keys installed Accounts answered first are dropped with the Account itself, whether or not the wallet asks one this run.
      accountKeyPinsOf(ctx)
      const triage = createTriageStore(ctx.privateSession ? { separateFrom: privateSeparateStart() } : { dir })
      // A forget written down while the grants file could not be used spares what a record this build cannot read holds, as the registry says when the forget is made.
      const keeps = (principal: string): boolean => ctx.integrations !== undefined && keptByNamedRecord(ctx.integrations, principal as Principal)
      const series = createSeriesStore({ now: Date.now, sleep: sleepOrAbort, log: (line) => { console.warn(line) } })
      const accountSpecific = createAccountSpecificGrants(ctx.privateSession ? null : accountSpecificFileOf(ctx.app.getPath('userData')), { noteProblem: (problem) => { noteProblem({ area: 'wallet', ...problem }) }, keeps })
      const siteKeys = createAccountKeyPins({ ...(ctx.privateSession ? {} : { dir }), file: SITE_KEYS_FILE, maxPerPrincipal: MAX_KEYS_PER_SITE, noteProblem: (problem) => { noteProblem({ area: 'wallet', ...problem }) } })
      // A site whose grant is gone holds no share: what it read is dropped with it.
      accountSpecific.onChange(() => { siteKeys.keepOnly(new Set(accountSpecific.all().map((grant) => grant.principal))) })
      started = {
        series,
        siteKeys,
        signingLog: new SigningLog(ctx.privateSession ? {} : { dir }),
        triage,
        connections: createConnections({ ...(ctx.privateSession ? {} : { dir }), triage, noteProblem: (problem) => { noteProblem({ area: 'wallet', ...problem }) } }),
        accountSpecific
      }
      publishAccountSpecific(started.accountSpecific)
    }
  }
}

export const walletSubsystem: Subsystem = createWalletSubsystem()
