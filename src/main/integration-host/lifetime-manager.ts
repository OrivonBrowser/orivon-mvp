// How long each host lives, and whether the integration behind it is well. A host with Background execution is started with the browser
// and kept; any other is started by the first call and put to sleep once it has gone unused for its idle time, counted from the end of its last answer (or sooner by the pool, when the machine
// is short of memory). No host is refused for room. A host that stops is started again by its supervisor on a backoff; one that stops three times in ten minutes, answers badly three times or misses its deadline three times is
// failing, and the router leaves it out of the order until a call is let through to find out. No Electron: the pool, the clock and the
// registry's view of the hosts come in, so the rules run under plain vitest.
import { createHostConsoleLimit } from './host-console.js'
import { integrationOfHost } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { IDLE_MS, dueToSleep, lifetimeStep, wakesAtLaunch } from '../../integrations/lifetime.js'
import type { HostedCondition, LifetimeEvent, LifetimeState } from '../../integrations/lifetime.js'
import { RETRY_AFTER_MS, createStrikes, failingWords } from '../../integrations/strikes.js'
import type { Failing, ProviderOutcomes, StrikeKind, Strikes } from '../../integrations/strikes.js'
import { callsInFlight } from './calls-in-flight.js'
import type { CallsInFlight } from './calls-in-flight.js'
import { createConditionReports } from './condition-reports.js'
import { createReportFactStore } from './report-facts.js'
import type { KeptStatement } from './report-facts.js'
import { hostLabelsIn } from './host-label.js'
import type { AcquireResult, HostEvent, HostPool, HostSpec } from './host-pool.js'

/** A code the host's document refused to take because its implementation lacks `missing`, functions of the standard that were added after it was built. */
export interface Lack {
  readonly code: string
  readonly missing: readonly string[]
}

/** What the rest of the browser reads of the hosts' lives. */
export interface IntegrationLifetime {
  stateOf: (principal: Principal) => LifetimeState
  /** Present while the integration has struck out: three strikes inside ten minutes, and no clean answer since. */
  failing: (principal: Principal) => Failing | undefined
  /** Whether the router leaves the integration out of its order now. */
  skipped: (principal: Principal) => boolean
  /** The health a host adds to its row's own: failing (by its host's strikes, or by what the integration reports of itself), starting, or waiting for the person. Undefined for a host that works. */
  conditionOf: (principal: Principal) => HostedCondition | undefined
  /**
   * What the integration says of how it stands (`orivonIntegration.condition`): a report under `id` with `words`, or without them the clearing of `id`. Never throws; a report that breaks a rule is dropped and logged.
   * A `standing` one states what is wrong now: it reads as failing at once and lasts until it is cleared, the document that said it is replaced or gone, or the integration is forgotten.
   * It changes how the row reads and never its place in the router's order.
   */
  report: (principal: Principal, id: string, words: string | undefined, standing?: boolean) => void
  /** What the integration says a bug report states of it (`orivonIntegration.report`). Never throws. */
  reportFacts: (principal: Principal, facts: unknown, detail: unknown) => void
  /** Counts a strike against an integration for something the channel or the adapter saw. */
  strike: (principal: Principal, kind: StrikeKind, reason: string) => void
  /** Notes that the document of a host refused `code` for want of `missing`, or, with none, that it provides `code` after all. The note lasts until a host of the integration provides the code, or the integration is forgotten: a host asleep or restarted is not a provider that gained the function. */
  noteLack: (principal: Principal, code: string, missing: readonly string[]) => void
  /** The codes the host's document refused, as last noted. */
  lacksOf: (principal: Principal) => readonly Lack[]
  /** The background instance of a component ended by itself, in `failure` or by returning. Counted like a host that stopped; the third in ten minutes makes the integration failing and puts its host to sleep, which ends the instance for good. */
  backgroundEnded: (principal: Principal, failure: string | undefined) => void
  /** What the router tells of each call. Ids that are not integrations are ignored. */
  readonly outcomes: ProviderOutcomes
  /** The state of every host the manager knows. */
  states: () => ReadonlyMap<Principal, LifetimeState>
  /** Called with the principal whenever its host changes state or its health does. Returns the removal. */
  onChange: (listener: (principal: Principal) => void) => () => void
}

export interface LifetimeManager extends IntegrationLifetime {
  /** Starts the host of an installed integration, or finds it live, and counts the call as use. */
  start: (principal: Principal) => Promise<AcquireResult>
  /** Starts the host of every integration with Background execution, one after the other. Never rejects. A host that does not start is tried again each minute. */
  launch: () => Promise<void>
  /** The integration's Background execution changed: a host that is up leaves, and one that now has the grant is started at once, unless the integration is failing. Never rejects. */
  applyBackground: (principal: Principal) => Promise<void>
  /** The statements kept, for a bug report. */
  statements: () => readonly KeptStatement[]
  /** The pool's word on a host's life. */
  onEvent: (principal: Principal, event: HostEvent) => void
  /** The integration is gone: nothing about it is kept. */
  forget: (principal: Principal) => void
  /** Stops the timers. The pool stops the hosts. */
  shutdown: () => void
}

export interface LifetimeDeps {
  readonly pool: Pick<HostPool, 'acquire' | 'sleep'>
  /** Whether the host of an integration is up now. Without it every integration whose strikes lapse is taken to have a host. */
  readonly live?: (principal: Principal) => boolean
  /** The host the registry says an installed integration has now; null when it has none. */
  readonly specOf: (principal: Principal) => HostSpec | null
  /** Why `specOf` reads none for an integration, when it is known (a start refused for the run, a removal under way): the log line of a refused start says it. */
  readonly whyNone?: (principal: Principal) => string | undefined
  /** Every installed integration that runs in a host of its own. */
  readonly installed: () => readonly Principal[]
  /** Whether the host carries something that putting it to sleep would cut (the connections of a tunnel): it counts as used. */
  readonly busy?: (principal: Principal) => boolean
  readonly strikes?: Strikes
  /** The name the person knows an integration by, which a failing one's words begin with when it reports itself. */
  readonly nameOf?: (principal: Principal) => string | undefined
  /** Whether the registry says an integration is an AI agent: what it states in a bug report is held to numbers and switches. */
  readonly isAgent?: (principal: Principal) => boolean
  /** How long every host that was not given Background execution may go unused; left out, each host's own (`HostSpec.idleMs`). */
  readonly idleMs?: number
  /** Which hosts are answering a call; the channels' own when left out. */
  readonly calls?: CallsInFlight
  readonly now?: () => number
  /** Calls `run` once after `ms`; returns the stop. */
  readonly setTimer?: (run: () => void, ms: number) => () => void
  /** This process is a private session: every principal a line of the log names is written as its kind and a hash of the run (`host-label.ts`), never with the site that offered it. */
  readonly privateSession?: boolean
  readonly log?: (message: string) => void
}

interface Life {
  state: LifetimeState
  lastUsed: number
  background: boolean
  /** The idle time of the spec last read for this host. */
  idleMs: number
  stopTimer: (() => void) | undefined
  /** Fires when the failing state can lapse, so the cards and the dot follow it with nobody reading. */
  lapseTimer: (() => void) | undefined
  /** Fires when a background host that did not start is tried again. */
  retryTimer: (() => void) | undefined
}

const NOT_STARTED = 'Could not start in the background'
/** Refusals that waiting a minute can change. */
const RETRIED: ReadonlySet<string> = new Set(['failed', 'ending', 'restarting'])

const realTimer = (run: () => void, ms: number): (() => void) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => { clearTimeout(timer) }
}

/** Whether `id` is the host of an integration, or the host that tests an install or an update of one: both are written about, so a developer reads why a check refused (`orivon://report`). Writing it decides nothing: no strike ends a host for a break of the protocol, and the crash strike, the call deadlines and the channel's allowance are as they are. */
const isIntegration = (id: string): boolean => integrationOfHost(id) !== null

export function createLifetimeManager (deps: LifetimeDeps): LifetimeManager {
  const now = deps.now ?? Date.now
  const calls = deps.calls ?? callsInFlight
  const setTimer = deps.setTimer ?? realTimer
  const write = deps.log ?? (() => {})
  const privateSession = deps.privateSession === true
  // Every line passes here, the condition reports' too, so no line of a private session names a site, whoever built its words.
  const log = (message: string): void => { write(hostLabelsIn(message, privateSession)) }
  const lives = new Map<Principal, Life>()
  /** The functions the document of a host lacked, by code, as the host told. */
  const lacks = new Map<Principal, Map<string, readonly string[]>>()
  /** The background hosts that were asked to start and did not. */
  const unstarted = new Set<Principal>()
  let forgetting = false
  const applying = new Set<Principal>()
  /** Whether the standards' providers exist, so a host can be started: the browser's launch or a first call says so. */
  let launched = false
  const listeners = new Set<(principal: Principal) => void>()
  const strikes = deps.strikes ?? createStrikes({ now })
  /** A page can earn a strike as often as it likes: each integration gets a page's allowance of lines about them. */
  const strikeLines = new Map<Principal, (line: string) => void>()
  /** What each integration says of itself, counted apart from the strikes against its host. */
  const reports = createConditionReports({ now, nameOf: deps.nameOf ?? (() => undefined), setTimer, log })
  /** What each integration last said a bug report states of it. */
  const facts = createReportFactStore({ log, now, ...(deps.isAgent === undefined ? {} : { isAgent: deps.isAgent }) })
  const logFailure = (error: unknown): void => { log(`[integration-host] starting a background host failed: ${String(error)}`) }

  const announce = (principal: Principal): void => {
    for (const listener of [...listeners]) {
      try {
        listener(principal)
      } catch (error) {
        log(`[integration-host] a listener of the lifetime failed: ${String(error)}`)
      }
    }
  }

  const lifeOf = (principal: Principal): Life => {
    let life = lives.get(principal)
    if (life === undefined) {
      life = { state: 'idle', lastUsed: now(), background: false, idleMs: IDLE_MS, stopTimer: undefined, lapseTimer: undefined, retryTimer: undefined }
      lives.set(principal, life)
    }
    return life
  }

  function step (principal: Principal, event: LifetimeEvent): void {
    const life = lifeOf(principal)
    const next = lifetimeStep(life.state, event)
    if (next === life.state) return
    life.state = next
    announce(principal)
  }

  /** The host is up: a background start that failed, or was stopped while its host opened, is no longer what the person is told. */
  function cameUp (principal: Principal): void {
    if (unstarted.delete(principal)) announce(principal)
    step(principal, 'up')
  }

  function stopTimer (life: Life): void {
    life.stopTimer?.()
    life.stopTimer = undefined
  }

  function stopAll (life: Life): void {
    stopTimer(life)
    life.lapseTimer?.()
    life.lapseTimer = undefined
    life.retryTimer?.()
    life.retryTimer = undefined
  }

  /** Reads the strikes when the failing state can lapse: they lapse only when read, and a card must not wait for a reader. */
  function watchLapse (principal: Principal): void {
    const life = lifeOf(principal)
    life.lapseTimer?.()
    life.lapseTimer = undefined
    const at = strikes.lapseAt(principal)
    if (at === undefined) return
    life.lapseTimer = setTimer(() => {
      life.lapseTimer = undefined
      if (strikes.failing(principal) !== undefined) watchLapse(principal)
    }, Math.max(0, at - now()) + 1)
  }

  /** Puts the host to sleep once it has gone unused for the idle time; a call in the meantime moves the moment back. */
  function watchIdle (principal: Principal): void {
    const life = lifeOf(principal)
    if (life.background || life.stopTimer !== undefined) return
    life.stopTimer = setTimer(() => {
      life.stopTimer = undefined
      // A host that is failing but up still sleeps; only one that is gone or leaving has nothing to put to sleep.
      if (life.state === 'idle' || life.state === 'sleeping') return
      if (deps.busy?.(principal) === true || calls.answering(principal)) life.lastUsed = now()
      life.lastUsed = Math.max(life.lastUsed, calls.answeredAt(principal) ?? 0)
      if (dueToSleep({ background: life.background, lastUsed: life.lastUsed, now: now(), idleMs: deps.idleMs ?? life.idleMs })) {
        step(principal, 'sleep')
        deps.pool.sleep(principal).catch((error: unknown) => { log(`[integration-host] ${principal} did not go to sleep: ${String(error)}`) })
        return
      }
      watchIdle(principal)
    }, Math.max(0, life.lastUsed + (deps.idleMs ?? life.idleMs) - now()))
  }

  reports.onChange(announce)

  strikes.onChange((principal) => {
    const failing = strikes.failing(principal)
    if (failing !== undefined) {
      log(`[integration-host] ${principal} is failing: ${failingWords(failing)}`)
      step(principal, 'fail')
      watchLapse(principal)
    } else if (!forgetting) {
      const life = lifeOf(principal)
      life.lapseTimer?.()
      life.lapseTimer = undefined
      // A clean answer or a lapse with a host up is a host that works; a lapse with none up is a host that waits to be asked, or for the browser to start it.
      const up = deps.live?.(principal) ?? true
      step(principal, up ? 'recover' : 'lapse')
      if (!up && deps.specOf(principal)?.background === true) startBackground(principal).catch(logFailure)
    }
    announce(principal)
  })

  /** Starts a host that has Background execution. When it does not start, the person is told and it is tried again after the retry time. */
  async function startBackground (principal: Principal): Promise<void> {
    const life = lifeOf(principal)
    life.retryTimer?.()
    life.retryTimer = undefined
    try {
      const result = await start(principal)
      if (result.ok) return
      // A host put to sleep or ended while it opened did start as far as it was let: whoever stopped it decides what runs next.
      if (result.reason === 'unknown' || result.stopped === true) {
        if (unstarted.delete(principal)) announce(principal)
        return
      }
      // The pool has said why in its own line (`host-pool.ts`), so a refusal is not said twice here.
      if (!RETRIED.has(result.reason)) {
        if (unstarted.delete(principal)) announce(principal)
        return
      }
    } catch (error) {
      // A start that threw was refused by nothing that logs: the line is the only trace of why no host runs.
      log(`[integration-host] ${principal} runs in the background and was not started: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (!unstarted.has(principal)) {
      unstarted.add(principal)
      announce(principal)
    }
    const current = lives.get(principal) ?? life
    current.retryTimer = setTimer(() => {
      current.retryTimer = undefined
      if (!lives.has(principal) || deps.specOf(principal)?.background !== true || deps.live?.(principal) === true) {
        if (unstarted.delete(principal)) announce(principal)
        return
      }
      startBackground(principal).catch(logFailure)
    }, RETRY_AFTER_MS)
  }

  async function start (principal: Principal): Promise<AcquireResult> {
    launched = true
    const life = lifeOf(principal)
    life.lastUsed = now()
    step(principal, 'ask')
    let result: AcquireResult
    try {
      result = await deps.pool.acquire(principal, () => {
        const spec = deps.specOf(principal)
        if (spec !== null) {
          life.background = spec.background
          life.idleMs = spec.idleMs ?? IDLE_MS
        }
        return spec
      }, undefined, () => deps.whyNone?.(principal))
    } catch (error) {
      step(principal, 'exit')
      throw error
    }
    if (result.ok) {
      cameUp(principal)
      watchIdle(principal)
    } else {
      if (result.reason === 'unknown') lives.delete(principal)
      else step(principal, 'exit')
      announce(principal)
    }
    return result
  }

  return {
    start,
    async launch () {
      launched = true
      const specs = deps.installed().flatMap((principal) => deps.specOf(principal) ?? [])
      for (const principal of wakesAtLaunch(specs)) await startBackground(principal)
    },
    async applyBackground (principal) {
      if (applying.has(principal)) return
      applying.add(principal)
      try {
        if (deps.live?.(principal) ?? lives.has(principal)) {
          const life = lifeOf(principal)
          stopTimer(life)
          step(principal, 'sleep')
          try {
            await deps.pool.sleep(principal)
          } catch (error) {
            log(`[integration-host] ${principal} did not stop for its new background setting: ${String(error)}`)
          }
        }
      } finally {
        applying.delete(principal)
      }
      if (launched && deps.specOf(principal)?.background === true && strikes.failing(principal) === undefined) await startBackground(principal)
    },
    onEvent (principal, event) {
      switch (event.kind) {
        case 'up':
          // A new document starts with nothing said: what the one before it stood on is its to say again.
          reports.dropStanding(principal)
          cameUp(principal)
          // A host the supervisor started again after a crash was not asked for by a call, and still sleeps once it goes unused.
          watchIdle(principal)
          return
        case 'exit':
          stopTimer(lifeOf(principal))
          // A host the pool put to sleep or ended has no document left to say anything. One that crashed is told as down and restarting right after: what its page said is kept until a new document is up.
          if (event.planned === true) reports.dropStanding(principal)
          step(principal, 'exit')
          return
        case 'down':
          // A host that was put to sleep, or ended, is not a crash; only one the supervisor will start again is.
          if (!event.restarting) {
            reports.dropStanding(principal)
            return
          }
          step(principal, 'crash')
          if (strikes.record(principal, 'crash') !== undefined) {
            // Starting it again and again would not help: it waits to be asked for, and the router lets a call through in time.
            deps.pool.sleep(principal).catch((error: unknown) => { log(`[integration-host] ${principal} did not stop starting: ${String(error)}`) })
          }
          return
      }
    },
    stateOf: (principal) => strikes.failing(principal) === undefined ? lives.get(principal)?.state ?? 'idle' : 'failed',
    failing: (principal) => strikes.failing(principal),
    skipped: (principal) => strikes.skipped(principal),
    conditionOf (principal) {
      const failing = strikes.failing(principal)
      if (failing !== undefined) return { status: 'failing', reason: failingWords(failing), since: failing.since, strikes: failing.strikes }
      const reported = reports.failingOf(principal)
      if (reported !== undefined) return { status: 'failing', ...reported }
      if (lives.get(principal)?.state === 'starting') return { status: 'starting' }
      return unstarted.has(principal) ? { status: 'needs-setup', reason: NOT_STARTED, startFailed: true } : undefined
    },
    report (principal, id, words, standing) {
      if (isIntegration(principal)) reports.report(principal, id, words, standing === true)
    },
    reportFacts (principal, stated, detail) {
      if (isIntegration(principal)) facts.report(principal, stated, detail)
    },
    statements: () => facts.all(),
    noteLack (principal, code, missing) {
      if (!isIntegration(principal)) return
      const kept = new Map(lacks.get(principal))
      if (missing.length === 0) {
        if (!kept.delete(code)) return
      } else {
        // Each start of the page tells again what it lacks: only a change is worth a line in the report and a new reading of the health.
        const before = kept.get(code)
        if (before !== undefined && before.length === missing.length && before.every((name, at) => name === missing[at])) return
        log(`[integration-host] ${principal}: its implementation of ${code} lacks ${missing.join(', ')}, so ${code} is not routed to it`)
        kept.set(code, [...missing])
      }
      if (kept.size === 0) lacks.delete(principal)
      else lacks.set(principal, kept)
      announce(principal)
    },
    lacksOf: (principal) => [...lacks.get(principal) ?? []].map(([code, missing]) => ({ code, missing })),
    strike (principal, kind, reason) {
      if (!isIntegration(principal)) return
      let say = strikeLines.get(principal)
      if (say === undefined) strikeLines.set(principal, say = createHostConsoleLimit(log, now, { leftOut: `more lines about the strikes of ${principal} are left out until the minute ends` }))
      say(`[integration-host] ${principal}: ${reason}`)
      strikes.record(principal, kind)
    },
    backgroundEnded (principal, failure) {
      if (!isIntegration(principal)) return
      log(`[integration-host] ${principal}: its background run ended${failure === undefined ? '' : ` (${failure})`}`)
      if (strikes.record(principal, 'crash') !== undefined) {
        // Starting it again and again would not help: the host leaves, and the router lets a call through in time.
        deps.pool.sleep(principal).catch((error: unknown) => { log(`[integration-host] ${principal} did not stop its background run: ${String(error)}`) })
      }
    },
    outcomes: {
      asked: (id, caller) => !isIntegration(id) || strikes.asked(id, caller),
      answered: (id) => { if (isIntegration(id)) strikes.clean(id) },
      missed: (id, askedAt, caller) => { if (isIntegration(id)) strikes.record(id, 'deadline', askedAt, caller) }
    },
    states: () => new Map([...lives].map(([principal, life]) => [principal, strikes.failing(principal) === undefined ? life.state : 'failed'])),
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    forget (principal) {
      // First, because the strikes tell the listener above, which would make a record for a host that is gone.
      forgetting = true
      try {
        strikes.forget(principal)
      } finally {
        forgetting = false
      }
      const life = lives.get(principal)
      if (life !== undefined) stopAll(life)
      reports.forget(principal)
      facts.forget(principal)
      lives.delete(principal)
      lacks.delete(principal)
      unstarted.delete(principal)
      announce(principal)
    },
    shutdown () {
      for (const life of lives.values()) stopAll(life)
      reports.shutdown()
    }
  }
}
