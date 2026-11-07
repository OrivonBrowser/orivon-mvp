// What the person's say to set aside the records this version of Orivon cannot read does beyond the files: it takes back what the records held, as a removal does
// for an integration that goes, and lets go of what a site keeps only while it has an integration here. The Health view and a ticked Delete both run it. No
// Electron: the stores come in, so it runs under plain vitest. See README.md.
import type { Principal } from '../../broker/policy/principal.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { Freed, IntegrationsService } from './integrations-service.js'
import type { Release } from './remove-integration.js'

/** The words a report carries for a set-aside, fixed because a report names no site. */
export const KEPT_SET_ASIDE_NOTE = 'Records this version of Orivon cannot read were set aside, and a copy of the file that held them was kept'
export const KEPT_SET_ASIDE_FAILED_NOTE = 'Records this version of Orivon cannot read could not be set aside, so they are kept as they were'

export interface KeptSetAsideDeps {
  /** The registry, read when it is asked: it is published after the shell exists. */
  readonly integrations: () => Pick<IntegrationsService, 'setAsideKept'> | undefined
  /** Takes back the code grants of an integration's principal and what its code stored; throws when the disk refuses, and then nothing is set aside. */
  readonly forgetGrants: (principal: Principal) => void
  /** Ends what a site let the integration use of an Account, and takes from the Account file the records of it that this build cannot read, which a start would read as live. */
  readonly dropAccountUse: (principal: Principal) => void
  /** Forgets the choice to run the integration on the fly for its site. */
  readonly forgetChoice: (principal: Principal) => void
  /** The integration principals of the site that a store other than the records still has something for: its on-the-fly choices and what it let use an Account. */
  readonly principalsOf: (site: string) => readonly Principal[]
  /** Lets go of what a site keeps only while it has an integration here, once none is left. Absent where the caller does that itself. */
  readonly release?: (origin: string) => Promise<Release>
  /** Writes the site down on the list of releases owed, for a start to ask again; false when it could not be. Used when a release is refused. */
  readonly oweRelease?: (origin: string) => boolean
  /**
   * Writes the site down as owed its release before anything is written, so a set-aside cut short before the release is finished by the next start. Returns what takes the entry
   * back when nothing was set aside, or undefined when the site was on the list already or the entry could not be written.
   */
  readonly owe?: (origin: string) => (() => void) | undefined
}

export type SetAsideOutcome =
  | { readonly ok: true, readonly records: number, readonly copy: string, readonly copies: readonly string[], readonly freed: number, readonly release?: Release, readonly leftover?: string }
  | { readonly ok: false, readonly reason: 'private-session' | 'not-saved' | 'unknown-entry' | 'unavailable', readonly detail?: string }

/** The principals a set-aside frees: those its records name that nothing else holds, and for a record that names no principal, each the site has something for that nothing holds. */
function principalsFreed (deps: Pick<KeptSetAsideDeps, 'principalsOf'>, freed: Freed): Principal[] {
  const unnamed = freed.sites.flatMap((site) => deps.principalsOf(site).filter((principal) => parsePrincipal(principal)?.kind === 'integration' && !freed.stillHeld(principal)))
  return [...new Set([...freed.principals, ...unnamed])]
}

/** The sites a set-aside lets go of: the one it was asked for, and every other whose integration it freed. */
function sitesFreed (origin: string, freed: Freed): string[] {
  const sites = new Set([origin, ...freed.sites])
  for (const principal of freed.principals) {
    const parsed = parsePrincipal(principal)
    if (parsed?.kind === 'integration') sites.add(parsed.origin)
  }
  return [...sites]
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
 * Sets aside the records of grants.json and the rows of installed.json kept for the site `origin`, copying each file first, and takes back what each integration they freed held: its code
 * grants before the file is written, its Account use and its on-the-fly choice in the same turn after, so the integration cannot run on the old grants or be
 * added back onto them. A disk that refuses before the write leaves the records and the Account use and choice as they were; the code grants already taken back
 * stay taken back, and the integration asks again once something can read its record. With `release`, the site is then let go of as it is after a removal; a
 * Delete passes none, since its own steps do that. A record that named another site frees that site's integration too, so each site it freed is let go of. The report
 * hears of the set-aside, and of a refusal.
 */
export async function setAsideKept (deps: KeptSetAsideDeps, origin: string, options: { readonly release: boolean }): Promise<SetAsideOutcome> {
  const integrations = deps.integrations()
  if (integrations === undefined) return { ok: false, reason: 'unavailable' }
  let going: Principal[] = []
  const unowe = deps.owe?.(origin)
  const done = integrations.setAsideKept(origin, {
    freeing: (freed) => {
      going = principalsFreed(deps, freed)
      for (const principal of going) deps.forgetGrants(principal)
    },
    freed: () => {
      for (const principal of going) {
        deps.dropAccountUse(principal)
        deps.forgetChoice(principal)
      }
    }
  })
  if (!done.ok) {
    unowe?.()
    if (done.reason === 'not-saved') noteProblem({ area: 'integration', summary: KEPT_SET_ASIDE_FAILED_NOTE, code: 'grants-set-aside-failed', detail: `${origin}: ${done.detail ?? 'the file could not be copied or written'}` })
    return done
  }
  noteProblem({ area: 'integration', summary: KEPT_SET_ASIDE_NOTE, code: 'grants-set-aside', detail: `${String(done.records)} record(s) kept for ${origin} set aside; ${String(going.length)} integration(s) freed; ${done.copies.length === 1 ? 'copy' : 'copies'} ${done.copies.join(', ')}` })
  const release = options.release ? await releasedAll(deps, sitesFreed(origin, done.freed)) : undefined
  return { ok: true, records: done.records, copy: done.copy, copies: done.copies, freed: going.length, ...(release === undefined ? {} : { release }), ...(done.leftover === undefined ? {} : { leftover: done.leftover }) }
}
