// What the package answers `LLM_0_1` with: one list of the models of every connection that is on, and each call answered by the first connection in the person's order that lists the model and
// can, moving to the next only before the first item. The key is read for the call that uses it and held by nothing else.
import type { IntegrationCallContext, IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import type { EngineCall, EngineFinal, EngineItem, EngineModel, EngineRequest, EngineUsage, FailureKind, ModelEngine } from '../engine-port.js'
import type { ConnectionStore } from './connection-store.js'
import { PLAN_KIND, isLocalConnection } from './connection.js'
import type { ModelConnection } from './connection.js'
import type { KeyStore } from './key-store.js'
import { listedModel } from './known.js'
import type { ListedModel } from './known.js'
import { effortOn } from './model-choice.js'
import type { ModelHealth } from './model-health.js'
import type { PlanPort } from './plan-port.js'
import type { UsageRecord } from './usage-record.js'
import { paymentWalk } from './who-pays.js'

/** What a server on this computer is sent as a key when the person gave none: a client library makes no request without one. */
const KEYLESS = 'orivon-local'
const NOTHING: EngineUsage = { inputTokens: 0, outputTokens: 0 }

export interface ProviderDeps {
  readonly engine: ModelEngine
  readonly store: ConnectionStore
  readonly keys: KeyStore
  readonly health: ModelHealth
  readonly usage: UsageRecord
  readonly plan?: PlanPort
  /** The `fetch` that reaches a connection's address. */
  readonly fetchFor: (connection: ModelConnection) => EngineCall['fetch']
  readonly errors: Pick<OrivonIntegrationHost, 'refusal' | 'limit'>
  readonly now: () => number
}

/** The failure kind an error carries, when it carries one. */
function kindOf (error: unknown, kinds: Readonly<Record<FailureKind, string>>): FailureKind | undefined {
  const held = error as { readonly kind?: unknown, readonly platformCode?: unknown } | null
  const kind = held?.kind ?? held?.platformCode
  return typeof kind === 'string' && Object.hasOwn(kinds, kind) ? kind as FailureKind : undefined
}

export function createProvider (deps: ProviderDeps): IntegrationImplementation {
  const { engine, store, keys, health } = deps

  const canBeAsked = (connection: ModelConnection): boolean => connection.on && (
    connection.kind === PLAN_KIND ? deps.plan !== undefined && deps.plan.signInState(connection.id) !== 'signed-out' : isLocalConnection(connection) || keys.has(connection.id))

  /** The model of `connection` a request runs: the one it names, or the one the person chose while the list holds it, or the first. */
  const modelFor = (connection: ModelConnection, named: string | undefined): EngineModel | undefined => named !== undefined
    ? connection.models.find((model) => model.id === named)
    : connection.models.find((model) => model.id === connection.model) ?? connection.models[0]

  async function keyFor (connection: ModelConnection): Promise<string> {
    if (connection.kind === PLAN_KIND) {
      if (deps.plan === undefined) throw Object.assign(new Error('no sign-in'), { kind: 'auth' })
      return await deps.plan.accessFor(connection.id)
    }
    const key = await keys.get(connection.id)
    if (key !== undefined) return key
    if (isLocalConnection(connection)) return KEYLESS
    throw Object.assign(new Error('no key'), { kind: 'auth' })
  }

  /** One connection's answer. Every end of it is written in the usage record and told to the connection's health. */
  async function * attempt (connection: ModelConnection, model: EngineModel, request: EngineRequest, context: IntegrationCallContext): AsyncGenerator<EngineItem, EngineFinal> {
    const stop = new AbortController()
    let timedOut = false
    let outcome = 'cancelled'
    let usage = NOTHING
    const ended = (): void => { stop.abort() }
    context.signal.addEventListener('abort', ended, { once: true })
    if (context.signal.aborted) ended()
    const timer = Number.isFinite(context.deadlineAt) ? setTimeout(() => { timedOut = true; ended() }, Math.max(0, context.deadlineAt - deps.now())) : undefined
    let answer: AsyncGenerator<EngineItem, EngineFinal> | undefined
    let sent = true
    try {
      // A plan that is spent is left alone: nothing is sent.
      if (connection.billing === 'subscription' && health.paused(connection.id)) {
        sent = false
        throw Object.assign(new Error('the plan is spent'), { kind: 'usage-limit' })
      }
      const levels = (await engine.effortLevels(connection.kind).catch(() => undefined))?.get(model.id)
      const effort = effortOn(levels === undefined ? undefined : { id: model.id, effortLevels: levels }, connection.effort)
      const apiKey = await keyFor(connection)
      const reach = deps.fetchFor(connection)
      const plan = connection.kind === PLAN_KIND ? deps.plan : undefined
      const caller = context.siteId ?? context.partition
      const call: EngineCall = { connection, model, apiKey, request, ...(effort === undefined ? {} : { effort }), ...(caller === undefined ? {} : { caller }), fetch: plan === undefined ? reach : plan.renewing(connection.id, reach), signal: stop.signal }
      answer = plan === undefined ? engine.answer(call) : plan.limited(engine.answer(call), request, ended)
      for (;;) {
        const step = await answer.next()
        if (step.done === true) {
          usage = step.value.usage
          if (timedOut) throw Object.assign(new Error('the call ran out of time'), { kind: 'timeout' })
          outcome = step.value.stopReason
          if (outcome !== 'cancelled') health.answered(connection.id)
          return step.value
        }
        yield step.value
      }
    } catch (error) {
      const failure = error as { readonly usage?: EngineUsage, readonly sent?: boolean } | null
      usage = failure?.usage ?? usage
      if (stop.signal.aborted && !timedOut) return { stopReason: 'cancelled', usage }
      const kind = timedOut ? 'timeout' : kindOf(error, engine.failureWords) ?? 'connection'
      outcome = kind
      // A model the connection could not be asked for says nothing about the connection; one the service refuses does.
      if (sent && (kind !== 'model-unavailable' || failure?.sent !== false)) health.failed(connection.id, kind)
      throw error
    } finally {
      clearTimeout(timer)
      context.signal.removeEventListener('abort', ended)
      stop.abort()
      await answer?.return({ stopReason: 'cancelled', usage }).catch(() => undefined)
      deps.usage.record(connection.id, outcome, usage)
    }
  }

  async function * respond (context: IntegrationCallContext, request: EngineRequest): AsyncGenerator<EngineItem, EngineFinal> {
    const problem = engine.requestProblem(request)
    if (problem !== undefined) throw deps.errors.refusal(problem)
    const walk = paymentWalk(store.paid, context.passedOver === true)
    let failed: unknown
    // A connection that does not list the model is passed over: it was not tried, so it holds nothing back.
    for (const connection of store.list()) {
      const model = connection.on ? modelFor(connection, request.model) : undefined
      if (model === undefined) continue
      if (!canBeAsked(connection)) {
        // A plan whose sign-in is gone has missed as much as one that refused: the call does not move on from it to a connection that bills.
        if (connection.kind === PLAN_KIND) walk.missed(connection)
        continue
      }
      // A model that cannot do what is asked is passed over like one that is not listed, so a connection below, or another provider, can answer.
      // A plan among them still holds back a connection that bills, as one that could not answer.
      if (engine.capabilityProblem(request, model) !== undefined) {
        walk.missed(connection)
        continue
      }
      if (!walk.passes(connection)) continue
      const answer = attempt(connection, model, request, context)
      let step: IteratorResult<EngineItem, EngineFinal>
      try {
        step = await answer.next()
      } catch (error) {
        failed = error
        walk.missed(connection)
        continue
      }
      try {
        while (step.done !== true) {
          yield step.value
          step = await answer.next()
        }
        return step.value
      } finally {
        await answer.return({ stopReason: 'cancelled', usage: NOTHING }).catch(() => undefined)
      }
    }
    // No words: the asker may be a site, and why a connection failed would tell it which service the person uses.
    if (walk.held()) throw deps.errors.limit('a plan could not answer, and paying per request is off')
    throw failed instanceof Error ? failed : new Error('no connection can answer')
  }

  /** A plan that is on and signed out, while paying per request is off: it answers nothing and still holds its models back from a connection below it that bills. */
  const holdsBack = (connection: ModelConnection): boolean => connection.on && connection.kind === PLAN_KIND && !canBeAsked(connection) && !store.paid()

  async function models (): Promise<ListedModel[]> {
    const seen = new Map<string, ListedModel>()
    // The maker's models listed so far. A site's call comes with the id of the first connection that lists the model, so a plan that is signed out is listed unless one asked before it offers the same.
    const makers = new Set<string>()
    for (const connection of store.list()) {
      const holding = holdsBack(connection)
      if (!holding && !canBeAsked(connection)) continue
      for (const model of connection.models) {
        const listed = await listedModel(engine, connection.kind, model)
        const maker = listed.known?.id ?? model.id
        if (holding && makers.has(maker)) continue
        makers.add(maker)
        if (!seen.has(model.id)) seen.set(model.id, listed)
      }
    }
    if (seen.size === 0) throw new Error('no connection can answer')
    return [...seen.values()]
  }

  return {
    models: async () => await models(),
    respond: (context, request) => respond(context, request as EngineRequest)
  }
}
