// The sites an Account serves, found through the per-site choices of the triage, and what removing the Account does to
// them: each loses its grant of the wallet code and its choice. The groups and the counters stay, so what was handed out
// stays used and importing the same phrase again does not hand an address out twice.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { SiteChoice, TriageEdit, TriageState } from '../../wallet/address-groups.js'
import { compatibleAccounts } from '../../wallet/triage.js'
import type { TriageSources } from '../../wallet/triage.js'
import type { TriageStore } from './triage-store.js'

/** An Account, named by its provider's registry id and its own id together. */
export interface AccountRef {
  readonly entryId: string
  readonly accountId: string
}

/** A site and the wallet code it was given an address for. */
export interface Served {
  readonly principal: string
  readonly code: string
}

/** The choices whose address comes from `account`: those that name it, and those that name none while it is the Account that answers their code first. */
export function choicesServedBy (sources: TriageSources, state: TriageState, account: AccountRef): readonly SiteChoice[] {
  const firstFor = new Map<string, boolean>()
  const answersFirst = (code: string): boolean => {
    let first = firstFor.get(code)
    if (first === undefined) {
      const lead = compatibleAccounts(sources, code)[0]
      first = lead?.offer.entryId === account.entryId && lead.offer.summary.id === account.accountId
      firstFor.set(code, first)
    }
    return first
  }
  return state.choices.filter((choice) => choice.accountId === undefined
    ? answersFirst(choice.code)
    : choice.accountEntryId === account.entryId && choice.accountId === account.accountId)
}

export interface ForgetServedDeps {
  readonly triage: Pick<TriageStore, 'edit'>
  /** Ends the site's grant of `code`; only a site's own principal reaches it. */
  readonly revoke: (principal: string, code: string) => void
  readonly log?: (message: string) => void
}

/** Ends the grants of `served` and drops their choices. A grant that cannot be ended is logged by the site and left; the choice goes either way. */
export function forgetServed (deps: ForgetServedDeps, served: readonly Served[]): void {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  for (const { principal, code } of served) {
    if (parsePrincipal(principal)?.kind !== 'site') continue
    try {
      deps.revoke(principal, code)
    } catch (error) {
      log(`[wallet] the grant of ${code} for ${principal} could not be ended: ${(error as Error).message}`)
    }
  }
  const gone = new Set(served.map(({ principal, code }) => `${principal}\n${code}`))
  const dropped = (state: TriageState): TriageEdit => ({ ok: true, state: { ...state, choices: state.choices.filter((choice) => !gone.has(`${choice.principal}\n${choice.code}`)) } })
  if (!deps.triage.edit(dropped).ok) log('[wallet] the choices of a removed Account could not be dropped')
}
