// What the person's say to set aside the records this version of Orivon cannot read does beyond the files: it takes back what the records held (the code
// grants, the grants in the broker's ledger and the files folder of each integration they freed), as a removal does for an integration that goes, and lets
// go of what a site keeps only while it has an integration here. The Health view and a ticked Delete both run it. No Electron: the stores come in, so it
// runs under plain vitest. See README.md.
import type { Principal } from '../../broker/policy/principal.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { blockedWords } from './blocked-lists.js'
import type { Freed, IntegrationsService } from './integrations-service.js'
import type { Release } from './remove-integration.js'

/** The words a report carries for a set-aside, fixed because a report names no site. */
export const KEPT_SET_ASIDE_NOTE = 'Records this version of Orivon cannot read were set aside, and a copy of the file that held them was kept'
export const KEPT_SET_ASIDE_FAILED_NOTE = 'Records this version of Orivon cannot read could not be set aside, so they are kept as they were'
export const KEPT_SET_ASIDE_HALF_NOTE = 'Rows this version of Orivon cannot read were set aside and a copy of the file that held them was kept, but the records of the other file could not be, so they are kept as they were'

export interface KeptSetAsideDeps {
  /** The registry, read when it is asked: it is published after the shell exists. */
  readonly integrations: () => Pick<IntegrationsService, 'setAsideKept' | 'holdsUnreadable' | 'blockedFiles'> | undefined
  /** Takes back the code grants of an integration's principal and what its code stored; throws when the disk refuses, and then nothing is set aside. */
  readonly forgetGrants: (principal: Principal) => void
  /**
   * Takes back what the principal holds beyond its code grants: its grants in the broker's ledger (with its handles, registration and version floor) and its
   * files folder. Run once the records are set aside, for each principal they freed that nothing else still holds; each part is tried whatever the other did,
   * and it rejects when either could not be forgotten. The set-aside stands, and the outcome says what was not forgotten.
   */
  readonly forgetHeld: (principal: Principal) => Promise<void>
  /** Ends what a site let the integration use of an Account, and takes from the Account file the records of it that this build cannot read, which a start would read as live. */
  readonly dropAccountUse: (principal: Principal) => void
  /** Forgets the choice to run the integration on the fly for its site. */
  readonly forgetChoice: (principal: Principal) => void
  /** The integration principals of the site that a store other than the records still has something for: its on-the-fly choices and what it let use an Account. */
  readonly principalsOf: (site: string) => readonly Principal[]
  /** Every site that store has something recorded for, which a set-aside of records that name no site frees the integrations of. Absent, such a set-aside frees nothing. */
  readonly tracedSites?: () => readonly string[]
  /** Lets go of what a site keeps only while it has an integration here, once none is left. Absent where the caller does that itself. */
  readonly release?: (origin: string) => Promise<Release>
  /** Writes the site down on the list of releases owed, for a start to ask again; false when it could not be. Used when a release is refused. */
  readonly oweRelease?: (origin: string) => boolean
  /**
   * Writes a site down as owed its release before the file is written, so a set-aside cut short before the release is finished by the next start. Asked of every site the set-aside
   * frees. Returns what takes the entry back when nothing was set aside or the set-aside leaves the site held, or undefined when the site was on the list already or the entry could not be written.
   */
  readonly owe?: (origin: string) => (() => void) | undefined
}

export type SetAsideOutcome =
  | { readonly ok: true, readonly records: number, readonly copy: string, readonly copies: readonly string[], readonly freed: number, readonly release?: Release, readonly leftover?: string }
  | { readonly ok: false, readonly reason: 'private-session' | 'not-saved' | 'unknown-entry' | 'unavailable' | 'list-unreadable', readonly detail?: string }
  | { readonly ok: false, readonly reason: 'half-set-aside', readonly copy: string, readonly detail: string }

/** The principals a set-aside frees: those its records name that nothing else holds, and for a record that names no principal, each the site has something for that nothing holds. */
function principalsFreed (deps: Pick<KeptSetAsideDeps, 'principalsOf' | 'tracedSites'>, freed: Freed): Principal[] {
  const unnamed = (freed.everySite ? deps.tracedSites?.() ?? [] : freed.sites).flatMap((site) => deps.principalsOf(site).filter((principal) => parsePrincipal(principal)?.kind === 'integration' && !freed.stillHeld(principal)))
  return [...new Set([...freed.principals, ...unnamed])]
}

/** The sites a set-aside lets go of: the one it was asked for (none, for records that name no site), and every other whose integration it freed. */
function sitesFreed (origin: string | null, freed: Freed, going: readonly Principal[]): string[] {
  const sites = new Set([...origin === null ? [] : [origin], ...freed.sites])
  for (const principal of [...freed.principals, ...going]) {
    const parsed = parsePrincipal(principal)
    if (parsed?.kind === 'integration') sites.add(parsed.origin)
  }
  return [...sites]
}

/**
 * Takes back what each of `principals` holds in the ledger and in its files folder, one after the other; the words that name those it could not, or
 * undefined when every one was forgotten.
 */
async function forgottenHeld (deps: Pick<KeptSetAsideDeps, 'forgetHeld'>, principals: readonly Principal[]): Promise<string | undefined> {
  const failed: string[] = []
  for (const principal of principals) {
    try {
      await deps.forgetHeld(principal)
    } catch (error) {
      console.warn(`[integrations] what ${principal} holds in the ledger or in its files folder was not all forgotten after its records were set aside: ${String(error)}`)
      failed.push(principal)
    }
  }
  return failed.length === 0 ? undefined : `the grants or the files folder of ${failed.join(', ')} were not forgotten`
}

/** The answers in the order of what the person is told: a release cut short with no start to try again says the most, one that a start tries again next, and one that went or found nothing to do the least. */
const WORST: readonly Release[] = ['unfinished', 'stuck', 'released', 'stays']

/**
 * What the release of one site answers. A release that rejects left something, and goes on the list of releases owed when it can, so that a start asks
 * again (`stuck`); when it cannot, no start does (`unfinished`).
 */
async function released (deps: Pick<KeptSetAsideDeps, 'release' | 'oweRelease'>, origin: string): Promise<Release | undefined> {
  if (deps.release === undefined) return undefined
  try {
    return await deps.release(origin)
  } catch (error) {
    console.warn(`[integrations] what ${origin} left behind could not be released after its records were set aside: ${String(error)}`)
    return deps.oweRelease?.(origin) === true ? 'stuck' : 'unfinished'
  }
}

/** Lets go of each site the set-aside freed, one after the other, and answers the one that went worst. */
async function releasedAll (deps: Pick<KeptSetAsideDeps, 'release' | 'oweRelease'>, sites: readonly string[]): Promise<Release | undefined> {
  const answers: Release[] = []
  for (const site of sites) {
    const answer = await released(deps, site)
    if (answer !== undefined) answers.push(answer)
  }
  return WORST.find((each) => answers.includes(each))
}

/**
 * Sets aside the records of grants.json and the rows of installed.json kept for the site `origin` (with `null`, those that name no site, which hold every integration of every site), copying each file first, and takes back what each integration they freed held: its code
 * grants before the file is written, its Account use and its on-the-fly choice in the same turn after, so the integration cannot run on the old grants or be
 * added back onto them. A disk that refuses before the write leaves the records and the Account use and choice as they were; the code grants already taken back
 * stay taken back, and the integration asks again once something can read its record. With `release`, the site is then let go of as it is after a removal; a
 * Delete passes none, since its own steps do that. A record that named another site frees that site's integration too, so each site it freed is let go of. The report
 * hears of the set-aside, and of a refusal.
 */
export async function setAsideKept (deps: KeptSetAsideDeps, origin: string | null, options: { readonly release: boolean }): Promise<SetAsideOutcome> {
  const integrations = deps.integrations()
  if (integrations === undefined) return { ok: false, reason: 'unavailable' }
  let going: Principal[] = []
  // Each site the set-aside lets go of is written down as owed its release before a file is written, and stays so only while the set-aside leaves it free.
  const owed = new Map<string, () => void>()
  const done = integrations.setAsideKept(origin, {
    freeing: (freed) => {
      going = principalsFreed(deps, freed)
      for (const site of sitesFreed(origin, freed, going)) {
        const unowe = deps.owe?.(site)
        if (unowe !== undefined) owed.set(site, unowe)
      }
      for (const principal of going) deps.forgetGrants(principal)
    },
    freed: (freed) => {
      // Those a record that stays still holds keep their Account use and choice: only after a half set-aside can one be held.
      for (const principal of going) {
        if (freed.stillHeld(principal)) continue
        deps.dropAccountUse(principal)
        deps.forgetChoice(principal)
      }
    }
  })
  if (!done.ok) {
    // Rows set aside that could not be put back leave the records of a site that has no row any more: the debt stays, and the finish the person presses for pays it.
    if (done.reason === 'half-set-aside') {
      noteProblem({ area: 'integration', summary: KEPT_SET_ASIDE_HALF_NOTE, code: 'grants-set-aside-half', detail: `${origin ?? 'no site'}: ${done.detail}; a copy of installed.json is kept as ${done.copy}` })
      return done
    }
    for (const unowe of owed.values()) unowe()
    if (done.reason === 'not-saved' || done.reason === 'list-unreadable') noteProblem({ area: 'integration', summary: KEPT_SET_ASIDE_FAILED_NOTE, code: 'grants-set-aside-failed', detail: `${origin ?? 'no site'}: ${done.detail ?? (done.reason === 'list-unreadable' ? 'a file of the registry cannot be used' : 'the file could not be copied or written')}` })
    // A file of the registry that cannot be used says which one and the way out, to whoever asked.
    return done.reason === 'list-unreadable' && done.detail === undefined ? { ...done, detail: blockedWords(integrations.blockedFiles()) } : done
  }
  // A site the set-aside leaves held by something this build cannot read owes nothing yet, and a start that finds the debt would release it once that is set aside by hand.
  for (const [site, unowe] of owed) if (integrations.holdsUnreadable(site) || integrations.blockedFiles().length > 0) unowe()
  // The code grants went before the file was written; the rest of what a freed principal holds goes now, and a principal a record that stays still holds keeps it.
  const notForgotten = await forgottenHeld(deps, going.filter((principal) => !done.freed.stillHeld(principal)))
  const leftover = [done.leftover, notForgotten].filter((part): part is string => part !== undefined).join('; ')
  noteProblem({ area: 'integration', summary: KEPT_SET_ASIDE_NOTE, code: 'grants-set-aside', detail: `${String(done.records)} record(s) kept for ${origin ?? 'no site'} set aside; ${String(going.length)} integration(s) freed${notForgotten === undefined ? '' : ` (${notForgotten})`}; ${done.copies.length === 1 ? 'copy' : 'copies'} ${done.copies.join(', ')}` })
  const release = options.release ? await releasedAll(deps, sitesFreed(origin, done.freed, going)) : undefined
  return { ok: true, records: done.records, copy: done.copy, copies: done.copies, freed: going.length, ...(release === undefined ? {} : { release }), ...(leftover === '' ? {} : { leftover }) }
}
