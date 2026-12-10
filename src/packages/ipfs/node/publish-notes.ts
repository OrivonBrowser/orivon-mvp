// What the node's page counts of the calls it answers in the publish and address groups, for the bug report (`../publish-report.ts`): each call by how it ended, the last reading of where the node stands
// in being reached, and how many names sites keep put again. Counts and closed words only. `counting` wraps an implementation so that each of its calls in a group is counted once, as it ends, and the
// reporter says the counts at its next look.
import type { IntegrationImplementation } from '../../../contracts/index.js'
import type { Reach } from '../../../protocols/ipfs-node/reach.js'
import { PUBLISH_GROUPS, groupReportOf, pageLoad, stateReportOf } from '../publish-report.js'
import type { PublishGroup, PublishOutcome, PublishReport, ReachWord, ReasonWord } from '../publish-report.js'

/** The group each function of the publish and address groups is counted under. */
const GROUP_OF: Readonly<Record<string, PublishGroup>> = {
  provide: 'announces',
  unprovide: 'withdrawals',
  published: 'lists',
  keyCreate: 'keys',
  namePublish: 'names',
  namePut: 'puts',
  nameUnkeep: 'puts'
}

export interface PublishNotes {
  /** Counts a call of `group` that ended as `outcome`. */
  readonly note: (group: PublishGroup, outcome: PublishOutcome) => void
  /** Takes in where the node stands in being reached, as `published` last read it. */
  readonly reached: (reach: Reach) => void
  /** What the page says now: a report for each group that counted something, and one for the state. */
  readonly reports: () => readonly PublishReport[]
}

export interface PublishNotesDeps {
  /** How many names sites keep put again. */
  readonly kept: () => number
  /** The stamp of this load of the page. */
  readonly load?: () => number
}

export function createPublishNotes (deps: PublishNotesDeps): PublishNotes {
  const counts: Record<PublishGroup, Partial<Record<PublishOutcome, number>>> = { announces: {}, withdrawals: {}, lists: {}, keys: {}, names: {}, puts: {} }
  let reach: { reach: ReachWord, reason: ReasonWord } = { reach: 'unknown', reason: 'none' }
  return {
    note: (group, outcome) => { counts[group][outcome] = Math.min((counts[group][outcome] ?? 0) + 1, Number.MAX_SAFE_INTEGER) },
    reached: (now) => { reach = { reach: now.reach, reason: now.reach === 'unreachable' ? now.reason : 'none' } },
    reports: () => {
      const load = (deps.load ?? pageLoad)()
      const groups = PUBLISH_GROUPS.map((group) => groupReportOf(group, counts[group], load)).filter((report): report is PublishReport => report !== undefined)
      return [...groups, stateReportOf({ ...reach, kept: deps.kept() })]
    }
  }
}

/**
 * `implementation` with each call of a counted function counted as it ends. `outcomeOf` says how an error ended the call; a function that answers `false` (a folder that was not announced, a name that was not kept) or
 * a put a newer record is ahead of is counted under its own word.
 */
export function counting (implementation: IntegrationImplementation, notes: Pick<PublishNotes, 'note'>, outcomeOf: (error: unknown) => PublishOutcome): IntegrationImplementation {
  const wrapped: Record<string, IntegrationImplementation[string]> = {}
  for (const [fn, answer] of Object.entries(implementation)) {
    const group = GROUP_OF[fn]
    if (group === undefined) {
      wrapped[fn] = answer
      continue
    }
    wrapped[fn] = async (context, ...args) => {
      let result: unknown
      try {
        result = await answer(context, ...args)
      } catch (error) {
        notes.note(group, outcomeOf(error))
        throw error
      }
      notes.note(group, result === false ? (fn === 'unprovide' ? 'not-announced' : 'not-kept') : (result as { readonly verdict?: unknown } | null)?.verdict === 'stale' ? 'stale' : 'ok')
      return result
    }
  }
  return wrapped
}
