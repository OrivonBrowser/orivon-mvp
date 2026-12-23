// What the package's page is told: the connections in the order they are asked, each with its health in fixed words, its calls and tokens today and the choice it offers. A row never holds a key, a token,
// an address, a prompt or an answer, and a test holds every field of it to that.
import type { ModelEngine } from '../engine-port.js'
import type { ConnectionRow, KindChoice, ModelsState, SignInState } from '../gui-wire.js'
import type { ConnectionStore } from './connection-store.js'
import { MAX_CONNECTIONS, PLAN_KIND, isLocalConnection } from './connection.js'
import type { ModelConnection } from './connection.js'
import type { KeyStore } from './key-store.js'
import { choiceView } from './model-choice.js'
import type { ModelHealth } from './model-health.js'
import type { MoveRecord } from './move-notes.js'
import type { PlanPort } from './plan-port.js'
import type { Removals } from './removals.js'
import type { ModelService } from './service.js'
import type { UsageRecord } from './usage-record.js'

export interface ViewDeps {
  readonly engine: ModelEngine
  readonly store: ConnectionStore
  readonly keys: KeyStore
  readonly removals: Removals
  readonly health: ModelHealth
  readonly usage: UsageRecord
  readonly plan?: PlanPort
  readonly moved: MoveRecord
}

/** The kinds the connect sheets offer: a sign-in is no kind to add. */
export function kindChoices (kinds: ModelEngine['kinds']): readonly KindChoice[] {
  return (Object.keys(kinds) as Array<keyof typeof kinds>).flatMap((kind): KindChoice[] => {
    const spec = kinds[kind]
    if (spec.key === 'sign-in') return []
    return [{ kind, label: spec.label, flow: spec.address === undefined ? 'local' : 'key', ...(spec.address === undefined ? {} : { address: spec.address }), key: spec.key === 'required' ? 'required' : 'optional' }]
  })
}

/** How a connection stands now: a key or sign-in that is missing is said before it is first asked. */
export function stateOf (deps: Pick<ViewDeps, 'engine' | 'keys' | 'health' | 'plan'>, connection: ModelConnection): Pick<ConnectionRow, 'state' | 'reason' | 'words' | 'since' | 'retryAt'> {
  const signedOut = connection.kind === PLAN_KIND
    ? deps.plan === undefined || deps.plan.signInState(connection.id) === 'signed-out'
    : !isLocalConnection(connection) && !deps.keys.has(connection.id)
  if (signedOut) return { state: 'needs-sign-in', reason: 'auth', words: deps.engine.failureWords.auth }
  const condition = deps.health.conditionOf(connection.id)
  if (condition === undefined) return { state: 'connected', reason: '', words: '' }
  // Only a plan that is spent is left alone until a time; a connection paid per request is asked on every call.
  const retry = condition.probeAt === undefined || connection.billing !== 'subscription' ? {} : { retryAt: condition.probeAt }
  return { state: condition.state, reason: condition.reason, words: condition.words, since: condition.since, ...retry }
}

export async function modelsState (deps: ViewDeps, service: Pick<ModelService, 'efforts'>, signIn: SignInState): Promise<ModelsState> {
  const rows = await Promise.all(deps.store.list().map(async (connection): Promise<ConnectionRow> => {
    const levels = await service.efforts(connection.kind)
    const offers = connection.models.map(({ id, name }) => ({ id, name, description: '', effortLevels: levels.get(id) ?? [] }))
    const today = deps.usage.today(connection.id)
    return {
      id: connection.id,
      kind: connection.kind,
      kindLabel: deps.engine.kinds[connection.kind].label,
      name: connection.name,
      billing: connection.billing,
      local: isLocalConnection(connection),
      on: connection.on,
      choice: choiceView(offers, offers[0]?.id ?? '', connection),
      ...stateOf(deps, connection),
      calls: today.calls,
      inputTokens: today.inputTokens,
      outputTokens: today.outputTokens
    }
  }))
  return {
    rows,
    moved: deps.moved.notes(),
    kinds: kindChoices(deps.engine.kinds),
    canSignIn: deps.plan !== undefined,
    ...(deps.plan === undefined ? {} : { signInWords: deps.plan.words }),
    full: rows.length >= MAX_CONNECTIONS,
    paid: deps.store.paid(),
    keysPersist: await deps.keys.persistent(),
    keysLeft: deps.removals.count(),
    signIn
  }
}
