// The `CodeProvider` of `LLM_0_1` that stands for one connection. It checks a request against the rules of the code before it connects anywhere,
// takes the key from the vault only to make the request, streams the library's answer as items, and tells the router, by the kind of failure,
// whether the next provider should be asked. Every call is written in the call record (never its content) and tells the connection's health how
// it ended. It holds no Electron object: the request leaves by the `fetch` it is given for the connection.
import { fail } from '../../../broker/errors.js'
import { NO_MODEL, UNLISTED_MODEL } from './call-ledger.js'
import type { CallLedger, LedgerOutcome } from './call-ledger.js'
import { createConversationKeys } from './conversation-key.js'
import { isLocalConnection } from './connection.js'
import { PLAN_KIND } from './plan-connection.js'
import type { ModelConnection } from './connection.js'
import type { CredentialVault } from '../../keyring/credential-vault.js'
import { classifyFailure, failureError, failureKindOf } from './failure-kinds.js'
import { guardedFetch } from './guarded-fetch.js'
import type { Fetch } from './guarded-fetch.js'
import { effortOn } from './model-choice.js'
import type { StoredChoice } from './model-choice.js'
import type { ModelHealth } from './model-health.js'
import { PLAN_ADDED_TOKENS } from './plan-connection.js'
import { renewingFetch } from './plan-fetch.js'
import { createOutputCut, cutUsage } from './plan-output.js'
import type { PlanSessions } from './plan-sessions.js'
import { ADDED_TOKENS, DEFAULT_OUTPUT_TOKENS } from './model-types.js'
import type { EffortLevel, ModelEntry, ModelFinal, ModelItem, ModelRequest } from './model-types.js'
import type { PiRunner } from './pi-bridge.js'
import { capabilityProblem, itemProblem, requestProblem } from './request-rules.js'
import { PiStreamFailure, mapPiEvents } from './stream-mapping.js'
import type { ThinkingStore } from './thinking-store.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standard-router.js'

export const MODEL_CODE = 'LLM_0_1'
/** What a server on this computer is sent as a key when the person gave none: the library will not make a request without one. */
const KEYLESS = 'orivon-local'

export interface ModelProviderDeps {
  readonly connection: ModelConnection
  /** The models the connection lists now, when the service has listed them again since it was made; the connection's own when absent. */
  readonly models?: () => readonly ModelEntry[]
  readonly vault: CredentialVault
  readonly ledger: CallLedger
  readonly health: ModelHealth
  readonly runner: PiRunner
  /** The sign-ins of the connections that sign in, instead of holding a key. */
  readonly plan?: PlanSessions
  /** The `fetch` that reaches the connection's address: the person's route for a service, a direct one for a server of this computer. */
  readonly fetchFor: (connection: ModelConnection) => Fetch
  readonly partiesOf: (context: ProviderContext) => ServedParties | undefined
  /** Where the thinking a model signed is kept for the next call of the same conversation. Absent: none is, and none is given back. */
  readonly thinking?: ThinkingStore
  /** What the person chose for the connection, read for each call: the model a request that names none runs, and the effort a model that takes one is asked to work at. */
  readonly choice?: () => StoredChoice
  /** Told what effort a call ran with (none when it asked for none), and whether the one chosen was left out because the model that ran does not take it. */
  readonly onEffort?: (ran: EffortLevel | undefined, dropped: boolean) => void
  readonly now: () => number
}

export function createModelProvider (deps: ModelProviderDeps): CodeProvider {
  const { connection } = deps
  const local = isLocalConnection(connection)
  const signsIn = connection.kind === PLAN_KIND
  /** The plan's route takes no output limit, so the provider keeps the request's own (`plan-output.ts`). */
  const keepsLimit = signsIn
  const { plan } = deps
  const listed = (): readonly ModelEntry[] => deps.models?.() ?? connection.models
  const keyOf = createConversationKeys()

  /** The key to make a request with, or why the connection cannot be asked now. */
  async function keyFor (): Promise<string> {
    // The sign-in of a plan is never read as a key: without the means to renew it the connection cannot be asked.
    if (signsIn) {
      if (plan === undefined) throw failureError('auth')
      return await plan.accessFor(connection.id)
    }
    const key = await deps.vault.get(connection.id)
    if (key !== undefined) return key
    if (local) return KEYLESS
    throw failureError('auth')
  }

  /** The model the person chose, while the connection still lists it. A choice it no longer lists is not applied. */
  const chosenModel = (): string | undefined => {
    const chosen = deps.choice?.().model
    return chosen !== undefined && listed().some((model) => model.id === chosen) ? chosen : undefined
  }

  /** The model the connection lists that the request names; for a request that names none, the one the person chose, or the connection's first. */
  const listedFor = (request: ModelRequest): ModelEntry | undefined => listed().find((model) => model.id === (request.model ?? chosenModel() ?? listed()[0]?.id))

  function entryFor (request: ModelRequest): ModelEntry {
    const entry = listedFor(request)
    if (entry === undefined) throw failureError('model-unavailable')
    return entry
  }

  async function * respond (request: ModelRequest, context: ProviderContext): AsyncGenerator<ModelItem, ModelFinal> {
    const started = deps.now()
    const caller = deps.partiesOf(context)?.caller
    const reach = deps.fetchFor(connection)
    const guard = guardedFetch(!signsIn || plan === undefined ? reach : renewingFetch(reach, async (rejected) => await plan.renew(connection.id, rejected)), connection.baseUrl)
    const controller = new AbortController()
    let timedOut = false
    let outcome: LedgerOutcome = 'cancelled'
    let usage = { inputTokens: 0, outputTokens: 0 }
    // The call record names a model only by an id the connection lists: the one the caller asked for is a string the caller chose.
    const model = listedFor(request)?.id ?? (request.model === undefined ? NO_MODEL : UNLISTED_MODEL)
    const stop = (): void => { controller.abort() }
    context.signal.addEventListener('abort', stop, { once: true })
    if (context.signal.aborted) stop()
    const timer = setTimeout(() => { timedOut = true; stop() }, Math.max(0, context.deadlineAt - started))
    let mapped: AsyncGenerator<ModelItem, ModelFinal> | undefined
    let waited = false
    let given = 0
    const limit = request.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS
    const cut = keepsLimit ? createOutputCut(limit) : undefined
    try {
      // A plan that is spent is left alone: nothing is sent, and the router goes on before the first item, to another provider only if the person allowed it.
      if (connection.billing === 'subscription' && deps.health.paused(connection.id)) {
        waited = true
        throw failureError('usage-limit')
      }
      const problem = requestProblem(request)
      if (problem !== undefined) {
        outcome = 'invalid'
        throw fail('invalid', problem)
      }
      const entry = entryFor(request)
      const unfit = capabilityProblem(request, entry)
      if (unfit !== undefined) {
        outcome = 'invalid'
        throw fail('invalid', unfit)
      }
      const wanted = deps.choice?.().effort
      const levels = (await deps.runner.effortLevels(connection.kind).catch(() => undefined))?.get(entry.id)
      const effort = effortOn(levels === undefined ? undefined : { id: entry.id, effortLevels: levels }, wanted)
      deps.onEffort?.(effort, wanted !== undefined && effort === undefined)
      const apiKey = await keyFor()
      // The service is given a key of the caller in place of the id the caller wrote (`conversation-key.ts`).
      const asked = request.conversationId === undefined ? request : { ...request, conversationId: keyOf(caller ?? 'unknown', request.conversationId) }
      // The thinking a model signed is kept under that key and nothing else of the caller's: a caller the router does not name, or a conversation with no id, has none kept.
      const scope = deps.thinking === undefined || caller === undefined || asked.conversationId === undefined ? undefined : deps.thinking.scope({ connection: connection.id, model: entry.id, conversation: asked.conversationId, key: apiKey })
      // Each turn found is one the call gives back; the record holds that count beside how the call ended, so a report can tell a call that carried thinking from one that did not.
      const turns = scope === undefined ? undefined : { find: (hash: string) => { const found = scope.find(hash); if (found !== undefined) given += 1; return found }, keep: scope.keep }
      mapped = mapPiEvents(deps.runner.stream({ connection: { ...connection, models: listed() }, entry, apiKey, request: asked, fetch: guard.fetch, signal: controller.signal, ...(effort === undefined ? {} : { effort }), ...(turns === undefined ? {} : { turns }) }), controller.signal)
      for (;;) {
        const step = await mapped.next()
        if (step.done === true) {
          if (timedOut) throw new PiStreamFailure('the call ran out of time', step.value.usage)
          usage = step.value.usage
          outcome = step.value.stopReason
          if (outcome !== 'cancelled') deps.health.answered(connection.id)
          return step.value
        }
        const wrong = itemProblem(step.value)
        if (wrong !== undefined) throw new PiStreamFailure('the library sent an item the code does not have', usage)
        const kept = cut === undefined ? step.value : cut.admit(step.value)
        if (kept !== undefined) yield kept
        if (cut?.reached === true) {
          // The route takes no limit, so the limit is kept here: the request is stopped upstream and the call ends as `length`.
          stop()
          usage = cutUsage(request, limit, cut.received)
          outcome = 'length'
          deps.health.answered(connection.id)
          return { stopReason: 'length', usage }
        }
      }
    } catch (error) {
      if (outcome === 'invalid') throw error
      if (controller.signal.aborted && !timedOut) return { stopReason: 'cancelled', usage }
      const known = failureKindOf(error)
      const evidence = guard.evidence()
      const kind = known ?? classifyFailure({
        ...(evidence ?? {}),
        message: `${error instanceof Error ? error.message : ''} ${evidence?.network ?? ''}`,
        timedOut,
        ...(error instanceof PiStreamFailure && error.overflow ? { overflow: true } : {})
      })
      outcome = kind
      // A model this connection does not list says nothing about the connection; one it lists and the service refuses does.
      if (!waited && (kind !== 'model-unavailable' || guard.count() > 0)) deps.health.failed(connection.id, kind)
      throw known === undefined ? failureError(kind) : error
    } finally {
      clearTimeout(timer)
      context.signal.removeEventListener('abort', stop)
      stop()
      await mapped?.return({ stopReason: 'cancelled', usage }).catch(() => undefined)
      deps.ledger.record({ at: started, caller: caller ?? 'unknown', provider: connection.id, model, destination: guard.origin, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, outcome, ...(given > 0 ? { thinkingGiven: given } : {}) })
    }
  }

  return {
    id: connection.id,
    name: connection.name,
    where: local ? 'this computer' : 'the service you connected',
    codes: [MODEL_CODE],
    billing: connection.billing,
    meterOverhead: signsIn ? PLAN_ADDED_TOKENS : ADDED_TOKENS,
    async call (_code, fn, args, context) {
      if (fn === 'models') {
        await keyFor()
        return listed().map((model) => ({ ...model }))
      }
      if (fn === 'respond') return respond(args[0] as ModelRequest, context)
      throw fail('invalid', `${fn} is not a function of this provider`)
    }
  }
}
