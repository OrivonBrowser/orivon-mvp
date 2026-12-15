// What the node's page counts of the calls it answers in the publish and address groups, for the bug report (`../publish-report.ts`): each call by how it ended, how many reads of a block, of the providers of a content id and of the signed record of a name it started, answered and failed by closed word, the last reading of where the node stands
// in being reached, how many names sites keep put again, what the node last said it holds, and how many ended sites and retired spaces the page has yet to let go of. Counts and closed words only. `counting` wraps an implementation so that each of its calls in a group is counted once, as it ends, and the
// reporter says the counts at its next look.
import type { IntegrationImplementation } from '../../../contracts/index.js'
import type { Reach } from '../../../protocols/ipfs-node/reach.js'
import { PUBLISH_GROUPS, READ_GROUPS, groupReportOf, pageLoad, readEndingOf, readReportOf, stateReportOf } from '../publish-report.js'
import type { KeyWord, PublishGroup, PublishOutcome, PublishReport, ReachWord, ReadEnding, ReadGroup, ReasonWord } from '../publish-report.js'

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
  /** Counts a read of `group` that started, or ended as `ending`: any word that is not a closed one of how a read fails is counted as `other`. */
  readonly noteRead: (group: ReadGroup, ending: string) => void
  /** Takes in where the node stands in being reached, as `published` last read it. */
  readonly reached: (reach: Reach) => void
  /** Takes in what the node last said it holds: how it keeps its keys, and the roots and names it keeps. */
  readonly holding: (held: { readonly keys: KeyWord, readonly roots: number, readonly names: number }) => void
  /** Takes in how many ended sites and retired spaces are still to be let go of, each as its list last read or was written: a count that is not given stays as it was. */
  readonly owing: (owed: { readonly sites?: number, readonly spaces?: number }) => void
  /** What the page says now: a report for each group that counted something, and one for the state. */
  readonly reports: () => readonly PublishReport[]
}

export interface PublishNotesDeps {
  /** How many names sites keep put again. */
  readonly kept: () => number
  /** Whether the node holds something it announces or names, so the page keeps it awake. */
  readonly held: () => boolean
  /** How many copies of kept folders the page holds for sites to open. */
  readonly copies?: () => number
  /** The stamp of this load of the page. */
  readonly load?: () => number
}

export function createPublishNotes (deps: PublishNotesDeps): PublishNotes {
  const counts: Record<PublishGroup, Partial<Record<PublishOutcome, number>>> = { announces: {}, withdrawals: {}, lists: {}, keys: {}, names: {}, puts: {}, previews: {}, copies: {} }
  const reads: Record<ReadGroup, Partial<Record<ReadEnding, number>>> = { block: {}, providers: {}, nameRecord: {} }
  let reach: { reach: ReachWord, reason: ReasonWord } = { reach: 'unknown', reason: 'none' }
  let holds: { keys: KeyWord, roots: number, names: number } = { keys: 'unknown', roots: 0, names: 0 }
  let owed: { sites?: number, spaces?: number } = {}
  return {
    note: (group, outcome) => { counts[group][outcome] = Math.min((counts[group][outcome] ?? 0) + 1, Number.MAX_SAFE_INTEGER) },
    noteRead: (group, ending) => {
      if (!READ_GROUPS.includes(group)) return
      const word: ReadEnding = ending === 'started' || ending === 'answered' ? ending : readEndingOf(ending)
      reads[group][word] = Math.min((reads[group][word] ?? 0) + 1, Number.MAX_SAFE_INTEGER)
    },
    reached: (now) => { reach = { reach: now.reach, reason: now.reach === 'unreachable' ? now.reason : 'none' } },
    holding: (now) => { holds = { keys: now.keys, roots: now.roots, names: now.names } },
    owing: (now) => { owed = { ...owed, ...now } },
    reports: () => {
      const load = (deps.load ?? pageLoad)()
      const groups = PUBLISH_GROUPS.map((group) => groupReportOf(group, counts[group], load)).filter((report): report is PublishReport => report !== undefined)
      const readGroups = READ_GROUPS.map((group) => readReportOf(group, reads[group], load)).filter((report): report is PublishReport => report !== undefined)
      return [...groups, ...readGroups, stateReportOf({ ...reach, kept: deps.kept(), held: deps.held(), ...holds, ...deps.copies === undefined ? {} : { copies: deps.copies() }, ...owed.sites === undefined ? {} : { pendingSites: owed.sites }, ...owed.spaces === undefined ? {} : { pendingSpaces: owed.spaces } })]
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
