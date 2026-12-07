// What each integration says of how it stands (`orivonIntegration.condition`), kept apart from the strikes the browser counts against a host:
// a report under an id is a strike of kind `reported` under `<principal>#<id>`, three inside ten minutes make the integration read as failing
// in its own words, and a report with no words clears the id. A standing report (`{ standing: true }`) is no strike: it states what is wrong now,
// reads as failing at once and lasts until it is cleared, replaced, or dropped with the document that said it (`dropStanding`). An id holds one kind
// at a time. The reports change what the person reads and nothing else: the router never asks them (`skipped` reads the host's own strikes only).
// A report that breaks a rule is dropped and a line says so in the debugging log. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_CONDITION_IDS, MAX_CONDITION_WORDS, conditionWordsOf, isConditionId } from '../../integrations/condition-report.js'
import { createStrikes, failingWords } from '../../integrations/strikes.js'
import { createHostConsoleLimit } from './host-console.js'

/** How a failing integration reads in the pages that show how each integration stands. */
export interface ReportedCondition {
  /** What follows 'Failing:': the integration's name, what it says and how many times. */
  readonly reason: string
  readonly since: number
  readonly strikes: number
}

export interface ConditionReports {
  /** One report under `id` with `words`, or with no words the clearing of `id`; `standing` makes it a statement of what is wrong now. Never throws: a report that breaks a rule is dropped and logged. */
  report: (principal: Principal, id: string, words: string | undefined, standing?: boolean) => void
  /** The document that made the standing reports of `principal` is gone or replaced: they are forgotten, and the listeners told when that changes what it reads as. Counted reports stay. */
  dropStanding: (principal: Principal) => void
  /** Why `principal` reads as failing now: the matter that has been failing longest. Undefined while none is. */
  failingOf: (principal: Principal) => ReportedCondition | undefined
  /** The integration is gone: nothing it said is kept. */
  forget: (principal: Principal) => void
  /** Called with the principal whenever what it says makes it fail or stops doing so. Returns the removal. */
  onChange: (listener: (principal: Principal) => void) => () => void
  /** Stops the timers. */
  shutdown: () => void
}

export interface ConditionReportsDeps {
  readonly now?: () => number
  /** The name the person knows the integration by, for the words of a failing one. */
  readonly nameOf: (principal: Principal) => string | undefined
  /** Calls `run` once after `ms`; returns the stop. */
  readonly setTimer: (run: () => void, ms: number) => () => void
  readonly log: (message: string) => void
}

const keyOf = (principal: Principal, id: string): string => `${principal}#${id}`

export function createConditionReports (deps: ConditionReportsDeps): ConditionReports {
  const now = deps.now ?? Date.now
  const strikes = createStrikes({ now })
  /** The ids each integration holds reports under, and whom each key belongs to: a principal holds a `#` of its own, so a key is never split. */
  const held = new Map<Principal, Set<string>>()
  const owners = new Map<string, Principal>()
  const timers = new Map<string, () => void>()
  /** What each integration said is wrong now, by key: the words, and when the matter began. */
  const standing = new Map<string, { readonly words: string, readonly since: number }>()
  const listeners = new Set<(principal: Principal) => void>()
  /** One allowance of lines for each integration, as its failed calls have, so a page that reports badly in a loop costs twenty lines a minute. */
  const says = new Map<Principal, (message: string) => void>()

  const sayFor = (principal: Principal): ((message: string) => void) => {
    let say = says.get(principal)
    if (say === undefined) {
      const write = createHostConsoleLimit((text) => { deps.log(text) }, now, { leftOut: `more lines about the conditions of ${principal} are left out until the minute ends` })
      say = (message) => { write(message, 'warn') }
      says.set(principal, say)
    }
    return say
  }

  const announce = (principal: Principal): void => {
    for (const listener of [...listeners]) listener(principal)
  }

  strikes.onChange((key) => {
    const principal = owners.get(key)
    if (principal !== undefined) announce(principal)
  })

  /** Reads the key when its failing state can lapse: strikes lapse only when read, and a card must not wait for a reader. */
  function watchLapse (key: string): void {
    timers.get(key)?.()
    timers.delete(key)
    const at = strikes.lapseAt(key)
    if (at === undefined) return
    timers.set(key, deps.setTimer(() => {
      timers.delete(key)
      if (strikes.failing(key) !== undefined) watchLapse(key)
    }, Math.max(0, at - now()) + 1))
  }

  /** The ids `principal` holds reports under, without those whose reports have all aged out. */
  function idsOf (principal: Principal): Set<string> {
    const ids = held.get(principal) ?? new Set<string>()
    for (const id of [...ids]) {
      if (strikes.count(keyOf(principal, id)) === 0 && !standing.has(keyOf(principal, id))) release(principal, id)
    }
    return ids
  }

  function release (principal: Principal, id: string): void {
    const key = keyOf(principal, id)
    timers.get(key)?.()
    timers.delete(key)
    owners.delete(key)
    held.get(principal)?.delete(id)
  }

  return {
    report (principal, id, words, asStanding = false) {
      const say = sayFor(principal)
      if (!isConditionId(id)) {
        say(`[integration-host] ${principal}: a condition was dropped: its id is a lower-case letter, then lower-case letters, digits and hyphens, at most 32 characters`)
        return
      }
      const key = keyOf(principal, id)
      if (words === undefined) {
        // The reports under the id are forgotten at once; the strikes tell the listeners when that ends a failure.
        const wasStanding = standing.delete(key)
        strikes.clean(key)
        release(principal, id)
        if (wasStanding) announce(principal)
        return
      }
      const said = conditionWordsOf(words)
      if (said === undefined) {
        say(`[integration-host] ${principal}: a condition was dropped: its words are plain text, one to ${String(MAX_CONDITION_WORDS)} characters`)
        return
      }
      const ids = idsOf(principal)
      if (!ids.has(id) && ids.size >= MAX_CONDITION_IDS) {
        say(`[integration-host] ${principal}: a condition was dropped: ${String(MAX_CONDITION_IDS)} ids hold reports already, so clear one before another is reported`)
        return
      }
      ids.add(id)
      held.set(principal, ids)
      owners.set(key, principal)
      if (asStanding) {
        // What the id held as counted reports gives way to the statement; the strikes tell the listeners if that ends a failure.
        strikes.clean(key)
        timers.get(key)?.()
        timers.delete(key)
        const before = standing.get(key)
        standing.set(key, { words: said, since: before?.since ?? now() })
        if (before?.words !== said) announce(principal)
        return
      }
      // A statement gives way to the first counted report, which begins its count from nothing.
      const wasStanding = standing.delete(key)
      strikes.report(key, said)
      if (strikes.failing(key) !== undefined) watchLapse(key)
      if (wasStanding) announce(principal)
    },
    failingOf (principal) {
      let first: { readonly since: number, readonly strikes: number, readonly words: string } | undefined
      for (const id of idsOf(principal)) {
        const key = keyOf(principal, id)
        const said = standing.get(key)
        const counted = said === undefined ? strikes.failing(key) : undefined
        const matter = said !== undefined ? { since: said.since, strikes: 1, words: `says ${said.words}` } : counted === undefined ? undefined : { since: counted.since, strikes: counted.strikes, words: failingWords(counted) }
        if (matter !== undefined && (first === undefined || matter.since < first.since)) first = matter
      }
      return first === undefined ? undefined : { reason: `${deps.nameOf(principal) ?? 'This integration'} ${first.words}`, since: first.since, strikes: first.strikes }
    },
    dropStanding (principal) {
      let dropped = false
      for (const id of [...held.get(principal) ?? []]) {
        if (!standing.delete(keyOf(principal, id))) continue
        release(principal, id)
        dropped = true
      }
      if (dropped) announce(principal)
    },
    forget (principal) {
      for (const id of [...held.get(principal) ?? []]) {
        strikes.forget(keyOf(principal, id))
        standing.delete(keyOf(principal, id))
        release(principal, id)
      }
      held.delete(principal)
      says.delete(principal)
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    shutdown () {
      for (const stop of timers.values()) stop()
      timers.clear()
    }
  }
}
