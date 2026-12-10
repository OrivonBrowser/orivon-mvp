// What the node's page tells the package's main side of what it published, for the bug report: how many announces, withdrawals, lists, address makings, name publishes and puts there were and how each ended,
// where the node stands in being reached, and how many names sites keep put again. Counts and closed words only: never a content id, a label, a name or a site. The page says them as flat scalars, as the
// host's report door takes them (`MAX_REPORT_KEYS`): one report for each group (`pub.group` and `pub.<outcome>`), and one for the state (`pub.state`). A report of a group names the whole count of that group and
// carries the stamp of this load of the page (`pub.page`), so a count that was lost is made up by the next, and the main side adds up the loads of the page, which each count from none. Apart from `main/` and `node/`
// because both read it, as `node-report.ts` is. Plain TypeScript for a Chromium page, and for plain vitest.

/** What a call is counted under. */
export const PUBLISH_GROUPS = ['announces', 'withdrawals', 'lists', 'keys', 'names', 'puts'] as const
export type PublishGroup = typeof PUBLISH_GROUPS[number]

/**
 * How a call ended: `ok`, or one of the words of a call that answered something other than its value (`stale` a put a newer record is ahead of, `not-kept` a name the site did not keep, `not-announced` a folder that was
 * not announced), or the way it failed: refused, over a bound, no provider able, no way for visitors to reach this computer, announcing switched off, the call ended first, or the node did not answer.
 */
export const PUBLISH_OUTCOMES = ['ok', 'stale', 'not-kept', 'not-announced', 'invalid', 'limit', 'unavailable', 'no-way', 'paused', 'stopped', 'failed'] as const
export type PublishOutcome = typeof PUBLISH_OUTCOMES[number]

/** What the page says of being reached, in the words the report states. */
export const REACH_WORDS = ['direct', 'punch', 'relay', 'checking', 'unreachable', 'off', 'unknown'] as const
export const REASON_WORDS = ['no-port-mapping', 'router-not-public', 'blocked', 'tunnel', 'symmetric-nat', 'no-public-relay', 'none'] as const
export type ReachWord = typeof REACH_WORDS[number]
export type ReasonWord = typeof REASON_WORDS[number]

/** The counts of every group, above zero only. */
export type PublishCounts = Readonly<Record<PublishGroup, Readonly<Partial<Record<PublishOutcome, number>>>>>

export interface PublishState {
  readonly reach: ReachWord
  readonly reason: ReasonWord
  /** How many names sites keep put again. */
  readonly kept: number
}

export type PublishReport = Record<string, string | number>

export type PublishPart =
  | { readonly kind: 'group', readonly group: PublishGroup, readonly outcomes: Readonly<Partial<Record<PublishOutcome, number>>>, readonly page: number | undefined }
  | { readonly kind: 'state', readonly state: PublishState }

const GROUP = 'pub.group'
const STATE = 'pub.state'
const PAGE = 'pub.page'
const REACH = 'pub.reach'
const REASON = 'pub.reason'
const KEPT = 'pub.kept'

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const oneOf = <T extends string>(value: unknown, words: readonly T[]): T | undefined => words.find((word) => word === value)

/** The stamp of this load of the page: the time it began, a whole number that no other load of the page shares. The main side only compares stamps and never states one. */
export const pageLoad = (): number => Math.round(performance.timeOrigin)

/** The report of one group's counts, or none while the group counted nothing. */
export function groupReportOf (group: PublishGroup, outcomes: Readonly<Partial<Record<PublishOutcome, number>>>, load: number): PublishReport | undefined {
  const report: PublishReport = { [GROUP]: group, [PAGE]: load }
  for (const outcome of PUBLISH_OUTCOMES) {
    const count = outcomes[outcome]
    if (whole(count)) report[`pub.${outcome}`] = count
  }
  return Object.keys(report).length > 2 ? report : undefined
}

/** The report of the state. */
export const stateReportOf = ({ reach, reason, kept }: PublishState): PublishReport => ({ [STATE]: 'now', [REACH]: reach, [REASON]: reason, [KEPT]: kept })

/** What a report holds, or undefined when it is no report of publishing. A group, a reach word or an outcome that is not one of the closed words, and a count that is not a whole number above zero, leave the report unread. */
export function partOfPublishReport (report: Readonly<Record<string, string | number | boolean>>): PublishPart | undefined {
  if (report[STATE] !== undefined) {
    const reach = oneOf(report[REACH], REACH_WORDS)
    const reason = oneOf(report[REASON], REASON_WORDS)
    const kept = report[KEPT]
    if (reach === undefined || reason === undefined || typeof kept !== 'number' || !Number.isSafeInteger(kept) || kept < 0) return undefined
    return { kind: 'state', state: { reach, reason, kept } }
  }
  const group = oneOf(report[GROUP], PUBLISH_GROUPS)
  if (group === undefined) return undefined
  const outcomes: Partial<Record<PublishOutcome, number>> = {}
  for (const outcome of PUBLISH_OUTCOMES) {
    const count = report[`pub.${outcome}`]
    if (whole(count)) outcomes[outcome] = count
  }
  const stamp = report[PAGE]
  return { kind: 'group', group, outcomes, page: whole(stamp) ? stamp : undefined }
}

/** Whether a report is of publishing, whether or not its words are the closed ones: it is not a report of the node's settings. */
export const isPublishReport = (report: Readonly<Record<string, string | number | boolean>>): boolean => report[GROUP] !== undefined || report[STATE] !== undefined

/** What a group's key in a report of its counts is, to keep each group's last report apart. */
export const reportKeyOf = (report: PublishReport): string => String(report[GROUP] ?? report[STATE])
