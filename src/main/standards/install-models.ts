// Puts the person's model connections into this process: reads the connections the profile kept, makes a provider and a registry row for each,
// leaves the secrets with the system keyring, and sends every request the way the browser sends its own. Called once by `install-standards.ts`,
// before the registry is put in charge of the order. Tied to Electron through `net`, `safeStorage` and the profile folder.
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { SESSION_ONLY_STORAGE } from '../keyring/seed-store.js'
import { setModelCallsReader, setModelReader } from '../diagnostics/model-hook.js'
import { exposeModelsForTests } from '../dev/dev-models.js'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import { createLocalRpcFetch } from '../../protocols/verifier-host/local-rpc-fetch.js'
import { installHostedRoads } from '../route/install-hosted-roads.js'
import { captureRedirect } from '../shell/redirect-capture.js'
import type { OpenedTab } from '../shell/redirect-capture.js'
import { ownConditionsOf } from '../integrations/own-conditions.js'
import { publishModels } from '../registry-models.js'
import type { SubsystemContext } from '../registry.js'
import { CLAUDE_CODE_KIND } from '../diagnostics/agent-model-calls.js'
import { agentModelCalls } from './agent-calls.js'
import { CLAUDE_CODE_ID } from './claude-code/limits.js'
import { createCallLedger, ledgerAgeBound } from './model-providers/call-ledger.js'
import { isLocalConnection } from './model-providers/connection.js'
import { createConnectionStore } from './model-providers/connection-store.js'
import { createCredentialVault } from './model-providers/credential-vault.js'
import { ledgerFile } from './model-providers/ledger-file.js'
import { guardedFetch } from './model-providers/guarded-fetch.js'
import { registerModelConditions } from './model-providers/model-conditions.js'
import { createModelHealth } from './model-providers/model-health.js'
import { createModelService } from './model-providers/model-service.js'
import type { ModelPlaces, ModelService } from './model-providers/model-service.js'
import { createPiRunner } from './model-providers/pi-bridge.js'
import { modelReadings } from './model-readings.js'
import { modelGroupOf } from './models-view.js'
import { installClaudeCode } from './install-claude-code.js'
import { createPlanFlow } from './model-providers/plan-flow.js'
import { createHostIdentity } from './model-providers/plan-host-id.js'
import { createPlanSessions } from './model-providers/plan-sessions.js'
import { OPENAI_ISSUER } from './model-providers/plan-sign-in.js'
import type { ProviderTable } from './router-types.js'
import { knownModels } from './site-models/known-models.js'
import { faceTable } from './site-models/site-face.js'
import { createSiteKey } from './site-models/site-key.js'
import type { StandardsService } from './standards-service.js'

/** How often the connections are looked through for a list of models that is due to be asked for again, and how long after the start the first look is. */
const REFRESH_CHECK_MS = 15 * 60 * 1000
const REFRESH_FIRST_MS = 60 * 1000

/** The longest a server may stay silent: a model that is loading, or reading a long prompt, sends nothing for a while. The call's own deadline still ends it. */
const LOCAL_IDLE_MS = 300_000

export interface ModelInputs {
  /** The person's choice, read at each call: may a call whose plan-paid connection could not answer go on to one paid per request. */
  readonly fallbackToPerRequest: () => boolean
  /** Opens `url` in a tab in front, in the window the person is using, for them to sign in on; undefined when there is no window. */
  readonly openSignInTab: (url: string) => OpenedTab | undefined
  /** How long the person's history is kept (the setting's own words) and when the choice changes: the call record is kept no longer than that. */
  readonly historyRetention: { readonly days: () => string, readonly onChange: (listener: () => void) => void }
}

/** The model service of this process, and the way to hand a site the providers of the person's order. */
export interface InstalledModels {
  readonly service: ModelService
  /** The table with the providers of `LLM_0_1` as a site is given them: one list of models in the browser's own ids (`site-models/README.md`). */
  readonly forSites: (table: ProviderTable) => ProviderTable
}

/**
 * Makes the model service of this process and publishes it. `bind` makes a provider the one that answers for a registry row. Throws when the
 * registry has not started, since a connection is a row of it.
 */
export function installModels (ctx: SubsystemContext, standards: StandardsService, bind: ModelPlaces['bind'], inputs: ModelInputs): InstalledModels {
  const integrations = ctx.integrations
  if (integrations === undefined) throw new Error('the registry of integrations has not started')
  const folder = ctx.app.getPath('userData')
  const isPrivate = ctx.privateSession
  // A hosted service is asked as the browser asks for itself: through the tunnel when the whole browser is on it, and only at a public address (`../route/hosted-road.ts`).
  // A server of this computer or of a home network is asked at the address the person gave and nowhere else, never through a tunnel.
  const roads = installHostedRoads()
  const hosted = roads('models')
  const local = createLocalRpcFetch({ idleTimeoutMs: LOCAL_IDLE_MS })
  const vault = createCredentialVault({ path: join(folder, 'model-credentials.json'), storage: isPrivate ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? safeStorage })
  // The sign-in service is asked by the person's route too, at its own origin alone and at a public address.
  const signInFetch = guardedFetch(roads('sign-in'), OPENAI_ISSUER).fetch
  const plan = {
    sessions: createPlanSessions({ vault, fetch: signInFetch, now: Date.now }),
    flow: createPlanFlow({
      fetch: signInFetch,
      host: createHostIdentity(vault),
      tab: { open: async (url, matches, signal) => { const opened = inputs.openSignInTab(url); return opened === undefined ? undefined : await captureRedirect(opened, matches, signal) } },
      now: Date.now
    })
  }
  const ledger = createCallLedger({ now: Date.now, maxAgeMs: () => ledgerAgeBound(inputs.historyRetention.days()), storage: ledgerFile(join(folder, 'model-calls.json')), privateSession: isPrivate })
  inputs.historyRetention.onChange(() => { ledger.retentionChanged() })
  const runner = createPiRunner()
  const service = createModelService({
    store: createConnectionStore({ path: join(folder, 'model-connections.json'), now: Date.now, privateSession: isPrivate }),
    vault,
    plan,
    ledger,
    health: createModelHealth(Date.now),
    runner,
    places: {
      addProvider: (provider) => { standards.providers.add(provider) },
      removeProvider: (id) => { standards.providers.remove(id) },
      bind,
      seedRows: (rows) => { integrations.seedBuiltIns(rows) },
      retireRows: (ids) => { integrations.retireBuiltIns(ids) }
    },
    fetchFor: (connection) => isLocalConnection(connection) ? local : hosted,
    partiesOf: (context) => standards.router.partiesOf(context),
    now: Date.now
  })
  service.start()
  // Never per call: the lists are asked for again on a schedule the service bounds, and the timers do not keep the process alive.
  const refresh = (): void => { void service.refreshDue().catch(() => undefined) }
  setTimeout(refresh, REFRESH_FIRST_MS).unref()
  setInterval(refresh, REFRESH_CHECK_MS).unref()
  standards.allowPerRequestFallback(inputs.fallbackToPerRequest)
  const claude = installClaudeCode(ctx, standards, bind, ledger, async () => await runner.catalogue('anthropic'))
  // The reader is synchronous and the keyring is asked once: until it has answered, a report states nothing of whether keys outlive the run.
  let keysPersist: boolean | undefined
  void service.keysPersist().then((persists) => { keysPersist = persists }, () => undefined)
  setModelReader(() => modelReadings({ statuses: service.statuses(), connections: service.connections(), claude: claude.status(), group: modelGroupOf(integrations.entries()), keysPersist }))
  // The agents' model calls are read from the record when a report asks, by the kind of connection that answered: the record's own id for a connection never leaves.
  setModelCallsReader((callers) => {
    const kinds = new Map(service.connections().map((connection) => [connection.id, connection.kind as string]))
    return agentModelCalls(ledger.entries(), callers, (id) => id === CLAUDE_CODE_ID ? CLAUDE_CODE_KIND : kinds.get(id))
  })
  publishModels(ctx, service)
  registerModelConditions(ownConditionsOf(ctx), service)
  exposeModelsForTests(service, () => ledger.entries())
  const siteKey = createSiteKey(vault)
  const catalogue = knownModels(runner)
  return { service, forSites: (table) => faceTable(table, { catalogue, key: async () => await siteKey.get(), allowPerRequest: inputs.fallbackToPerRequest }) }
}
