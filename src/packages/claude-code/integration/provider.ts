// What the package answers `LLM_0_1` with: the person's own Claude Code. A request is checked against the rules of the code before any program is started; the
// answer is read from the session the conversation belongs to; a failure says which kind it is in the browser's own error, and never in words, since the asker may
// be a site and the words would tell it which service the person uses. A call never moves from the plan to a provider paid request by request unless the person
// turned that on: with it off, a call this connection was tried for and could not answer ends here with `limit`.
import type { IntegrationCallContext, IntegrationImplementation, OrivonIntegrationHost, OrivonNative } from '../../../contracts/index.js'
import { createConversationKeys } from '../../../standards/llm/conversation-key.js'
import { failureError, failureKindOf } from '../../../standards/llm/failure-words.js'
import type { FailureKind } from '../../../standards/llm/failure-words.js'
import { DEFAULT_OUTPUT_TOKENS } from '../../../standards/llm/model-types.js'
import type { ModelFinal, ModelItem, ModelRequest, ModelUsage } from '../../../standards/llm/model-types.js'
import { capabilityProblem, itemProblem, requestProblem } from '../../../standards/llm/request-rules.js'
import { readSegment } from './claude-segment.js'
import { claudeFailureKind } from './cli-events.js'
import type { RetryError, StartupRefusal } from './cli-events.js'
import { askForModels } from './detect.js'
import type { AskOptions } from './detect.js'
import { FIRST_ITEM_MS, MAX_INSTRUCTIONS_CHARS, USAGE_PROBE_MS } from './limits.js'
import type { EffortLevel } from './limits.js'
import { checkProgram, CHECK_WORDS } from './login.js'
import type { CheckCode, CheckResult } from './login.js'
import { createModelDetector, effortFor, fallbackList, listedEntry, runsFrom } from './model-list.js'
import type { ClaudeModelList } from './model-list.js'
import { createSessionManager } from './session-manager.js'
import type { Lease, SessionManager } from './session-manager.js'
import type { Settings } from './settings.js'

/** The words the person reads of a failing connection; the asker is told only the kind. */
export const CONDITION_WORDS: Readonly<Record<FailureKind, string>> = {
  auth: 'Claude Code is not signed in with your plan.',
  'usage-limit': 'Your Claude plan is used up. It is asked again in ten minutes.',
  'rate-limit': 'Claude Code is asked too often or is busy.',
  'too-large': 'A conversation was too long for the model.',
  'model-unavailable': 'Claude Code does not offer that model.',
  timeout: 'Claude Code did not answer in time.',
  connection: 'Claude Code could not be started or reached.',
  rejected: 'Claude Code was refused.',
  'local-address': 'Claude Code could not be reached.'
}

/** The kind of failure a check that did not pass is told as. */
const kindOfCheck = (code: CheckCode): FailureKind => code === 'refused-here' ? 'rejected' : ['not-signed-in', 'api-key-login', 'other-login', 'not-first-party', 'organisation-plan', 'unknown-plan'].includes(code) ? 'auth' : 'connection'

export interface Counts {
  calls: number
  readonly outcomes: Record<string, number>
  inputTokens: number
  outputTokens: number
  readonly efforts: Record<string, number>
  effortsDropped: number
  keptAlive: number
  apiRetries: number
  readonly apiRetriesBy: Record<string, number>
  readonly sessionsRefused: Record<string, number>
}

export interface ProviderDeps {
  readonly native: OrivonNative
  readonly settings: Settings
  readonly host: Pick<OrivonIntegrationHost, 'refusal' | 'limit' | 'condition'>
  readonly now: () => number
  /** Told after anything a page or a report states has changed. */
  readonly changed: () => void
  readonly checkTimeoutMs?: number
  readonly detect?: AskOptions
  readonly startTimeoutMs?: number
  readonly firstItemMs?: number
}

export interface ClaudeProvider {
  readonly implementation: IntegrationImplementation
  readonly manager: SessionManager
  readonly counts: Counts
  /** Runs the version and login checks now, and says what they found. */
  check: () => Promise<CheckResult>
  lastCheck: () => CheckResult | undefined
  /** The program's models as last found, or the fallback list. */
  held: () => ClaudeModelList
  /** The program's models, asking it when there are none or the last answer was a fallback. */
  models: () => Promise<ClaudeModelList>
  /** Checks again, asks the program its models again and lets a spent plan be tried now: the person's "Check again". */
  refresh: () => Promise<void>
  /** When the spent plan is next tried, or undefined when none is spent. */
  spentUntil: () => number | undefined
}

export function createClaudeProvider (deps: ProviderDeps): ClaudeProvider {
  const counts: Counts = { calls: 0, outcomes: {}, inputTokens: 0, outputTokens: 0, efforts: {}, effortsDropped: 0, keptAlive: 0, apiRetries: 0, apiRetriesBy: {}, sessionsRefused: {} }
  const keyOf = createConversationKeys()
  const bump = (record: Record<string, number>, key: string): void => { record[key] = (record[key] ?? 0) + 1 }
  let last: CheckResult | undefined
  let spent: number | undefined

  const detector = createModelDetector({ ask: async () => await askForModels(deps.native, deps.detect), kept: deps.settings, now: deps.now })
  let renewing: Promise<unknown> | undefined
  let checking: Promise<CheckResult> | undefined

  async function check (): Promise<CheckResult> {
    const result = await checkProgram(deps.native, deps.checkTimeoutMs)
    last = result
    if (result.ok) deps.host.condition('program')
    else deps.host.condition('program', CHECK_WORDS[result.code].slice(0, 80), { standing: true })
    deps.changed()
    return result
  }

  /** The checked program's version for a session; a check that fails is the failure the router is to see. */
  async function version (): Promise<string> {
    const result = await check()
    if (result.ok) return result.version
    bump(counts.sessionsRefused, result.code)
    throw failureError(kindOfCheck(result.code))
  }

  const manager = createSessionManager({
    native: deps.native,
    version,
    now: deps.now,
    ...(deps.startTimeoutMs === undefined ? {} : { startTimeoutMs: deps.startTimeoutMs }),
    onStartRefused: (why: StartupRefusal) => { bump(counts.sessionsRefused, why) }
  })

  /** The list for a call: asked of a program that passes the check, and the one it gave last, or the fallback, for this time when it does not. */
  async function models (): Promise<ClaudeModelList> {
    if (last?.ok !== true) {
      // A site's call asks for the list and then for the answer: the two share one check.
      checking ??= check().finally(() => { checking = undefined })
      if (!(await checking).ok) return detector.known() ?? fallbackList('no-program')
    }
    const before = detector.held()
    const list = await detector.list().catch(() => fallbackList('no-program'))
    if (list !== before) deps.changed()
    return list
  }

  /**
   * The list for a listing: the one the program gave last, at once and whatever the check would say, renewed behind the answer. A plan that is signed out or slow to start still says which
   * models are its own, so a call for one reaches `respond`, which ends it, and does not pass to a provider that bills. A program that never gave a list and fails its check has none to say, and the listing fails.
   */
  async function listing (): Promise<ClaudeModelList> {
    const known = detector.known()
    // The fallback list is the browser's: from a program that also fails its check, answering with it would say the program does not offer a model it never said anything of.
    if (known === undefined) {
      const list = await models()
      if (list.source !== 'detected' && last?.ok !== true) throw failureError('connection')
      return list
    }
    renewing ??= models().catch(() => undefined).finally(() => { renewing = undefined })
    return known
  }

  function spentUntil (): number | undefined {
    if (spent !== undefined && deps.now() >= spent) spent = undefined
    return spent
  }

  function failed (kind: FailureKind): void {
    if (kind === 'usage-limit') spent = deps.now() + USAGE_PROBE_MS
    deps.host.condition(kind === 'usage-limit' ? 'plan' : 'program', CONDITION_WORDS[kind], { standing: true })
  }

  function answered (): void {
    spent = undefined
    deps.host.condition('program')
    deps.host.condition('plan')
  }

  async function * respond (context: IntegrationCallContext, request: ModelRequest): AsyncGenerator<ModelItem, ModelFinal> {
    const problem = requestProblem(request) ?? (request.instructions !== undefined && request.instructions.length > MAX_INSTRUCTIONS_CHARS ? 'the instructions are longer than this provider takes' : undefined)
    if (problem !== undefined) throw deps.host.refusal(problem)
    const started = deps.now()
    const controller = new AbortController()
    let timedOut = false
    let outcome = 'cancelled'
    let usage: ModelUsage = { inputTokens: 0, outputTokens: 0 }
    let lease: Lease | undefined
    let readToEnd = false
    let waited = false
    /** The program may offer the model asked for: from here on a failure is the plan's, a model it then refuses included. */
    let offered = false
    const items: ModelItem[] = []
    const stop = (): void => { controller.abort() }
    context.signal.addEventListener('abort', stop, { once: true })
    if (context.signal.aborted) stop()
    const overdue = (): void => { timedOut = true; stop() }
    const timer = Number.isFinite(context.deadlineAt) ? setTimeout(overdue, Math.max(0, context.deadlineAt - started)) : undefined
    const starting = setTimeout(overdue, deps.firstItemMs ?? FIRST_ITEM_MS)
    /** `work`, given up when the call is over: neither a check nor a start of the program is waited for past that. */
    const whileWanted = async <T>(work: Promise<T>): Promise<T> => {
      let over: () => void = () => {}
      const ended = new Promise<never>((_resolve, reject) => { over = () => { reject(failureError('timeout')) } })
      if (controller.signal.aborted) over()
      controller.signal.addEventListener('abort', over, { once: true })
      try { return await Promise.race([work, ended]) } finally { controller.signal.removeEventListener('abort', over) }
    }
    try {
      // A plan that is spent is left alone until it is next tried: no program is looked for or started, and nothing is sent.
      if (spentUntil() !== undefined) {
        waited = true
        throw failureError('usage-limit')
      }
      const list = await whileWanted(models())
      const chosen = runsFrom(list, request.model, deps.settings.model())
      // A program that never gave a list has said of no model that it does not offer it. Where none can be started at all, as in the host that tests a package at its install, an id nobody knows is just unknown.
      offered = chosen !== undefined || (list.source !== 'detected' && !(last?.ok === false && (last.code === 'not-granted' || last.code === 'not-started')))
      if (chosen === undefined) throw failureError('model-unavailable')
      // A program that cannot be used says so before a session is started for it.
      if (last?.ok !== true) throw failureError(kindOfCheck(last?.code ?? 'not-started'))
      const unfit = capabilityProblem(request, chosen.entry)
      if (unfit !== undefined) {
        outcome = 'invalid'
        throw deps.host.refusal(unfit)
      }
      const wanted = deps.settings.effort()
      const effort: EffortLevel | undefined = effortFor(chosen, wanted)
      bump(counts.efforts, effort ?? 'none')
      if (wanted !== undefined && effort === undefined) counts.effortsDropped += 1
      const caller = context.siteId ?? context.partition ?? 'unknown'
      // A conversation is kept in the site's space, which a Clear of its data replaces; the site id outlives a Clear.
      const key = request.conversationId === undefined ? undefined : await keyOf(context.partition ?? caller, request.conversationId)
      const leasing = manager.lease(request, chosen.entry.id, effort, key, { caller, ...(context.partition === undefined ? {} : { partition: context.partition }), ...(context.siteId === undefined ? {} : { siteId: context.siteId }) })
      try {
        lease = await whileWanted(leasing)
      } catch (error) {
        // A session that opens after the call gave up is ended.
        void leasing.then(async (late) => { await manager.drop(late.session) }).catch(() => undefined)
        throw error
      }
      const reading = readSegment(lease.session, controller.signal, request.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS, {
        onKept: () => { counts.keptAlive += 1 },
        onRetry: (why: RetryError) => { counts.apiRetries += 1; bump(counts.apiRetriesBy, why) }
      })
      for (;;) {
        const step = await reading.next()
        if (step.done === true) {
          if (timedOut) throw failureError('timeout')
          const { cut, ...final } = step.value
          usage = final.usage
          outcome = final.stopReason
          // A program stopped in the middle of a message cannot be asked anything more, so a cut answer ends the session as a cancel does.
          readToEnd = outcome !== 'cancelled' && cut !== true
          if (outcome !== 'cancelled') answered()
          return final
        }
        if (itemProblem(step.value) !== undefined) throw failureError('rejected')
        clearTimeout(starting)
        items.push(step.value)
        yield step.value
      }
    } catch (error) {
      if (outcome === 'invalid') throw error
      if (controller.signal.aborted && !timedOut) return { stopReason: 'cancelled', usage }
      const known = failureKindOf(error)
      const kind = known ?? claudeFailureKind({ timedOut, said: error instanceof Error ? error.message : '' })
      outcome = kind
      // A model the provider does not list says nothing about the connection, and a call that was held moves neither the time it is next tried nor the count.
      if (kind !== 'model-unavailable' && !waited) failed(kind)
      // The plan was tried and nothing else of its own can answer: with paying per request off, no other provider is asked. No words: the asker may be a site.
      if (items.length === 0 && (offered || kind !== 'model-unavailable') && !deps.settings.paid()) throw deps.host.limit('a plan could not answer, and paying per request is off')
      throw known === undefined ? failureError(kind) : error
    } finally {
      clearTimeout(timer)
      clearTimeout(starting)
      context.signal.removeEventListener('abort', stop)
      stop()
      if (lease !== undefined) await (readToEnd ? manager.finish(lease, items, true) : manager.drop(lease.session)).catch(() => undefined)
      counts.calls += 1
      bump(counts.outcomes, outcome)
      counts.inputTokens += usage.inputTokens
      counts.outputTokens += usage.outputTokens
      deps.changed()
    }
  }

  return {
    implementation: {
      models: async () => (await listing()).models.map(listedEntry),
      respond: (context, request) => respond(context, request as ModelRequest)
    },
    manager,
    counts,
    check,
    lastCheck: () => last,
    held: detector.held,
    models,
    async refresh () {
      spent = undefined
      deps.host.condition('plan')
      detector.forget()
      if ((await check()).ok) await models()
    },
    spentUntil
  }
}
