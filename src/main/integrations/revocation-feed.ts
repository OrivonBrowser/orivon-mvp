// Asks, about once a day, for the newest revocation list, and hands a newer one to the registry. The list is one fixed file
// for everyone, so the request names nothing of the person: it reveals no site and carries no identifier. It is read through the
// function it is handed, which for the browser is the verifier (a `.eth` name proved, its content checked by its hash) and the
// route Orivon's own requests take. The list is not signed, so one is taken only while the name is proven. A private window starts none.
import type { RevocationList } from '../../integrations/revocations.js'
import { parseRevocations } from '../../integrations/revocations.js'
import type { FetchedJson } from '../browsing/score-provider-client.js'
import type { IntegrationsService } from './integrations-service.js'
import { readAnsweredAt, writeAnsweredAt, writeCachedRevocations } from './revocation-store.js'
import type { Log } from './stored-file.js'

/**
 * The Orivon name the list is published at. The verifier proves the name and checks the file against its content hash, so a
 * gateway cannot alter it. The name holds the content id of the list, or a key, whose record is signed by that key: a new
 * list is then published with no change of the name. Provisional: the name is set up with the first published list; until it answers, the list the build
 * carries stands.
 */
export const REVOCATION_ADDRESS = 'https://revocations.orivonstack.eth/revocations.json'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** When the feed asks. */
export interface FeedSchedule {
  /** An answer is asked for again after this. */
  readonly answeredEveryMs: number
  /** A fetch that got no answer is tried again after this. */
  readonly retryAfterMs: number
  /** The first fetch waits this long after start, so it does not compete with the first window. */
  readonly startDelayMs: number
  /** How often the schedule is looked at. */
  readonly tickMs: number
}

export const DEFAULT_SCHEDULE: FeedSchedule = { answeredEveryMs: 24 * HOUR, retryAfterMs: 6 * HOUR, startDelayMs: MINUTE, tickMs: HOUR }

export type FeedOutcome = 'taken' | 'current' | 'missing' | 'failed' | 'refused'

export interface RevocationFeedDeps {
  readonly userData: string
  readonly address: string
  /** Reads an address as JSON: `netFetchJson`, which takes the route of Orivon's own requests. */
  readonly fetchJson: (url: string) => Promise<FetchedJson>
  /** Whether where the name behind `url` points was proven, not only said by a node or a resolver: asked after the list is read. */
  readonly proven: (url: string) => Promise<boolean>
  readonly integrations: Pick<IntegrationsService, 'revocations' | 'setRevocations'>
  /** Called with a list the registry took, after it turned the rows off. */
  readonly onTaken?: ((list: RevocationList) => void) | undefined
  readonly now?: () => number
  readonly log?: Log
  readonly schedule?: Partial<FeedSchedule>
}

export interface RevocationFeed {
  /** One fetch now, whatever the schedule says. Never throws, and never runs two at once: a second call waits for the first. */
  readonly check: () => Promise<FeedOutcome>
  readonly stop: () => void
}

/** Whether the schedule asks for a fetch: the last answer is a day old, and the last attempt is not recent. */
export function feedIsDue (now: number, answeredAt: number, attemptedAt: number, schedule: FeedSchedule = DEFAULT_SCHEDULE): boolean {
  return now - answeredAt >= schedule.answeredEveryMs && now - attemptedAt >= schedule.retryAfterMs
}

export function startRevocationFeed (deps: RevocationFeedDeps): RevocationFeed {
  const now = deps.now ?? Date.now
  const schedule: FeedSchedule = { ...DEFAULT_SCHEDULE, ...deps.schedule }
  const log: Log = deps.log ?? ((message: string) => { console.warn(message) })
  const storedAt = readAnsweredAt(deps.userData, log)
  let answeredAt = storedAt > now() ? 0 : storedAt
  let attemptedAt = 0
  let running: Promise<FeedOutcome> | undefined

  async function fetchOnce (): Promise<FeedOutcome> {
    attemptedAt = now()
    const answer = await deps.fetchJson(deps.address)
    if (answer.kind === 'missing') return 'missing'
    if (answer.kind === 'failed') {
      log(`[integrations] the revocation list could not be fetched: ${answer.reason}`)
      return 'failed'
    }
    // A list nobody proved could switch off anything, or lift what is off. It does not count as an answer, so it is asked again.
    if (!await deps.proven(deps.address)) {
      log('[integrations] the revocation list fetched was left out: who publishes it could not be proven')
      return 'failed'
    }
    const parsed = parseRevocations(answer.body, now())
    if (!parsed.ok) {
      log(`[integrations] the revocation list fetched was refused: ${parsed.reason}`)
      return 'refused'
    }
    if (parsed.dropped > 0) log(`[integrations] ${String(parsed.dropped)} entries of the revocation list did not hold and were left out`)
    answeredAt = now()
    try {
      writeAnsweredAt(deps.userData, answeredAt)
    } catch (error) {
      log(`[integrations] the time of the last revocation answer was not kept: ${String(error)}`)
    }
    if (parsed.list.issued <= deps.integrations.revocations().issued) return 'current'
    try {
      writeCachedRevocations(deps.userData, parsed.list)
    } catch (error) {
      log(`[integrations] the revocation list was not kept for the next start: ${String(error)}`)
    }
    if (!deps.integrations.setRevocations(parsed.list)) return 'current'
    deps.onTaken?.(parsed.list)
    return 'taken'
  }

  const check = async (): Promise<FeedOutcome> => {
    running ??= fetchOnce().catch((error: unknown): FeedOutcome => {
      log(`[integrations] the revocation list could not be fetched: ${String(error)}`)
      return 'failed'
    }).finally(() => { running = undefined })
    return await running
  }

  const tick = (): void => {
    // orivon:floating-ok -- `check` catches everything `fetchOnce` can throw
    if (feedIsDue(now(), answeredAt, attemptedAt, schedule)) void check()
  }
  const first = setTimeout(tick, schedule.startDelayMs)
  const timer = setInterval(tick, schedule.tickMs)
  first.unref()
  timer.unref()
  return {
    check,
    stop: () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }
}
