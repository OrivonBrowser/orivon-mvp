// The `CodeProvider` of `LLM_0_1` that stands for the person's Claude Code. It checks a request against the rules of the code before any program
// is started, reads the answer from the session the conversation belongs to, tells the router by the kind of failure whether the next provider
// should be asked, and writes every call in the call record (never its content) and tells the connection's health how it ended.
import { fail } from '../../../broker/errors.js'
import { NO_MODEL, UNLISTED_MODEL } from '../model-providers/call-ledger.js'
import type { CallLedger, LedgerOutcome } from '../model-providers/call-ledger.js'
import { createConversationKeys } from '../model-providers/conversation-key.js'
import { failureError, failureKindOf } from '../model-providers/failure-kinds.js'
import type { FailureKind } from '../model-providers/failure-kinds.js'
import type { ModelHealth } from '../model-providers/model-health.js'
import { DEFAULT_OUTPUT_TOKENS } from '../model-providers/model-types.js'
import type { ModelFinal, ModelItem, ModelRequest, ModelUsage } from '../model-providers/model-types.js'
import { capabilityProblem, itemProblem, requestProblem } from '../model-providers/request-rules.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standard-router.js'
import { claudeFailureKind } from './cli-events.js'
import type { RetryError } from './cli-events.js'
import { readSegment } from './claude-segment.js'
import { CLAUDE_API_ORIGIN, CLAUDE_CODE_ID, CLAUDE_METER_OVERHEAD, MAX_INSTRUCTIONS_CHARS } from './limits.js'
import type { EffortLevel } from './limits.js'
import { effortFor, runsFrom } from './model-list.js'
import type { ClaudeModelList } from './model-list.js'
import type { Lease, SessionManager } from './session-manager.js'

export const MODEL_CODE = 'LLM_0_1'

export interface ClaudeProviderDeps {
  readonly manager: SessionManager
  readonly ledger: CallLedger
  readonly health: ModelHealth
  readonly partiesOf: (context: ProviderContext) => ServedParties | undefined
  readonly now: () => number
  /** The program's models now: the ones it listed, or the fallback list. It may ask the program, and never throws. */
  readonly models: () => Promise<ClaudeModelList>
  /** The list last made, without asking the program: what a call that ends before its model is looked up is recorded by. */
  readonly heldModels: () => ClaudeModelList
  /** The model the person chose for this connection, read for each call: what a request that names none runs while the list still holds it. A request that names a model runs that one. */
  readonly model?: () => string | undefined
  /** The reasoning effort the person chose for this connection, read for each call. A call runs at it only when its model lists it. */
  readonly effort?: () => string | undefined
  /** Told what effort a call ran with (none when it passed no `--effort`), and whether a chosen effort was left out because the model does not list it. */
  readonly onEffort?: (ran: EffortLevel | undefined, dropped: boolean) => void
  /** Told how every failed call ended, for the count a report states. */
  readonly onFailure?: (kind: FailureKind) => void
  /** Told once for each answer that was kept going by usage items sent while the program worked and nothing else came (`../model-providers/keep-alive.ts`). */
  readonly onKeptAlive?: () => void
  /** Told for each retry of a request the program reports it made by itself, with the fixed word for why. */
  readonly onApiRetry?: (error: RetryError) => void
}

export function createClaudeProvider (deps: ClaudeProviderDeps): CodeProvider {
  const keyOf = createConversationKeys()

  async function * respond (request: ModelRequest, context: ProviderContext): AsyncGenerator<ModelItem, ModelFinal> {
    const started = deps.now()
    const controller = new AbortController()
    let timedOut = false
    let outcome: LedgerOutcome = 'cancelled'
    let usage: ModelUsage = { inputTokens: 0, outputTokens: 0 }
    // The call record names a model only by an id the program is offered: the one the caller asked for is a string the caller chose.
    const unlisted = request.model === undefined ? NO_MODEL : UNLISTED_MODEL
    let model = runsFrom(deps.heldModels(), request.model, deps.model?.())?.entry.id ?? unlisted
    let lease: Lease | undefined
    let readToEnd = false
    let waited = false
    const items: ModelItem[] = []
    const stop = (): void => { controller.abort() }
    context.signal.addEventListener('abort', stop, { once: true })
    if (context.signal.aborted) stop()
    const timer = setTimeout(() => { timedOut = true; stop() }, Math.max(0, context.deadlineAt - started))
    try {
      // A plan that is spent is left alone until the time the Models page names: no program is looked for or started and nothing is sent, and the router goes on before the first item.
      if (deps.health.paused(CLAUDE_CODE_ID)) {
        waited = true
        throw failureError('usage-limit')
      }
      const refused = requestProblem(request) ?? (request.instructions !== undefined && request.instructions.length > MAX_INSTRUCTIONS_CHARS ? 'the instructions are longer than this provider takes' : undefined)
      if (refused !== undefined) {
        outcome = 'invalid'
        throw fail('invalid', refused)
      }
      const chosen = runsFrom(await deps.models(), request.model, deps.model?.())
      model = chosen?.entry.id ?? unlisted
      if (chosen === undefined) throw failureError('model-unavailable')
      const entry = chosen.entry
      const unfit = capabilityProblem(request, entry)
      if (unfit !== undefined) {
        outcome = 'invalid'
        throw fail('invalid', unfit)
      }
      const wanted = deps.effort?.()
      const effort = effortFor(chosen, wanted)
      deps.onEffort?.(effort, wanted !== undefined && effort === undefined)
      const caller = deps.partiesOf(context)?.caller ?? 'unknown'
      lease = await deps.manager.lease(request, entry.id, effort, request.conversationId === undefined ? undefined : keyOf(caller, request.conversationId))
      const reading = readSegment(lease.session, controller.signal, request.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS, { ...(deps.onKeptAlive === undefined ? {} : { onKept: deps.onKeptAlive }), ...(deps.onApiRetry === undefined ? {} : { onRetry: deps.onApiRetry }) })
      for (;;) {
        const step = await reading.next()
        if (step.done === true) {
          if (timedOut) throw failureError('timeout')
          const { cut, ...final } = step.value
          usage = final.usage
          outcome = final.stopReason
          // A program stopped in the middle of a message cannot be asked anything more, so a cut answer ends the session as a cancel does.
          readToEnd = outcome !== 'cancelled' && cut !== true
          if (outcome !== 'cancelled') deps.health.answered(CLAUDE_CODE_ID)
          return final
        }
        if (itemProblem(step.value) !== undefined) throw failureError('rejected')
        items.push(step.value)
        yield step.value
      }
    } catch (error) {
      if (outcome === 'invalid') throw error
      if (controller.signal.aborted && !timedOut) return { stopReason: 'cancelled', usage }
      const known = failureKindOf(error)
      const kind = known ?? claudeFailureKind({ timedOut, said: error instanceof Error ? error.message : '' })
      outcome = kind
      // A model the provider does not list says nothing about the connection, and a call that was held neither moves the time the next one is let through nor counts as a failure of the plan.
      if (kind !== 'model-unavailable' && !waited) deps.health.failed(CLAUDE_CODE_ID, kind)
      deps.onFailure?.(kind)
      throw known === undefined ? failureError(kind) : error
    } finally {
      clearTimeout(timer)
      context.signal.removeEventListener('abort', stop)
      stop()
      if (lease !== undefined) await (readToEnd ? deps.manager.finish(lease, items, true) : deps.manager.drop(lease.session)).catch(() => undefined)
      deps.ledger.record({ at: started, caller: deps.partiesOf(context)?.caller ?? 'unknown', provider: CLAUDE_CODE_ID, model, destination: CLAUDE_API_ORIGIN, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, outcome })
    }
  }

  return {
    id: CLAUDE_CODE_ID,
    name: 'Claude',
    where: 'the Claude Code on this computer',
    codes: [MODEL_CODE],
    billing: 'subscription',
    meterOverhead: CLAUDE_METER_OVERHEAD,
    async call (_code, fn, args, context) {
      if (fn === 'models') return (await deps.models()).models.map(({ entry }) => ({ ...entry }))
      if (fn === 'respond') return respond(args[0] as ModelRequest, context)
      throw fail('invalid', `${fn} is not a function of this provider`)
    }
  }
}
