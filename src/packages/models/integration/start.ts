// The hidden page's work: answers `LLM_0_1` over the person's connections, answers the package's page, and says to the browser what is wrong and what a report states. Everything it needs of the
// page and of the engine is handed in.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import type { EngineCall, ModelEngine } from '../engine-port.js'
import { reportCondition, reportLeftKeys } from './condition.js'
import { createConnectionStore } from './connection-store.js'
import { PLAN_KIND } from './connection.js'
import type { ModelConnection } from './connection.js'
import { createKeyStore } from './key-store.js'
import { createModelHealth } from './model-health.js'
import { createMoveRecord } from './move-notes.js'
import type { PlanPort } from './plan-port.js'
import { createProvider } from './provider.js'
import { createRemovals } from './removals.js'
import { factsOf } from './report.js'
import type { Report } from './report.js'
import { serveChannel } from './serve.js'
import type { HostChannel } from './serve.js'
import { createModelService } from './service.js'
import type { KeptText } from './storage.js'
import { createUsageRecord } from './usage-record.js'
import { modelsState } from './view.js'

export const MODELS_CODE = 'LLM_0_1'
/** How often, while it is up, the host looks for a list of models that is due. */
const REFRESH_CHECK_MS = 15 * 60 * 1000

export interface HostDeps {
  readonly surface: OrivonIntegrationHost & { readonly report?: Report }
  readonly engine: ModelEngine
  readonly plan?: PlanPort
  readonly kept: KeptText
  readonly fetchFor: (connection: ModelConnection) => EngineCall['fetch']
  readonly now?: () => number
  readonly channel?: HostChannel
}

export function startModels (deps: HostDeps): void {
  const { surface, engine, plan, kept } = deps
  const now = deps.now ?? Date.now
  const store = createConnectionStore({ kinds: engine.kinds, kept, now })
  const keys = createKeyStore({ secrets: surface.secrets, kept })
  const health = createModelHealth(now, engine.failureWords)
  const record = createUsageRecord({ kept, now })
  // A call is counted after it ends, which no listener of the store or the health hears of when nothing else changed.
  const usage: typeof record = { ...record, record: (connection, outcome, tokens) => { record.record(connection, outcome, tokens); changed() } }
  const removals = createRemovals({ kept, keys, listed: (id) => store.get(id) !== undefined, ...(plan === undefined ? {} : { plan }) })
  const shared = { engine, store, keys, removals, health, usage, moved: createMoveRecord({ kept, store }), fetchFor: deps.fetchFor, ...(plan === undefined ? {} : { plan }) }
  const service = createModelService({ ...shared, now, changed: () => { changed() } })
  const state = async (): ReturnType<typeof modelsState> => await modelsState(shared, service, service.signInState())
  const push = serveChannel(service, state, deps.channel)

  /** Says how things stand, once however many changes came together. */
  let due = false
  function changed (): void {
    if (due) return
    due = true
    queueMicrotask(() => {
      due = false
      const facts = { ...shared, connections: store.list() }
      reportCondition(facts, surface.condition)
      reportLeftKeys(removals.count(), surface.condition)
      void (async () => {
        surface.report?.(factsOf(facts, await keys.persistent()))
        await push()
      })().catch((error: unknown) => { console.warn('the state of the model connections could not be told', error) })
    })
  }
  store.onChange(changed)
  health.onChange(changed)

  surface.provide(MODELS_CODE, createProvider({ ...shared, errors: surface, now: () => now() }))

  const refresh = (): void => { void service.refreshDue().catch((error: unknown) => { console.warn('asking the services for their models failed', error) }) }
  refresh()
  void removals.retry().then(changed)
  void plan?.warm(store.list().filter((connection) => connection.kind === PLAN_KIND).map((connection) => connection.id)).then(changed, () => undefined)
  setInterval(refresh, REFRESH_CHECK_MS)
  changed()
}
