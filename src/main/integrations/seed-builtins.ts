// Registers the built-ins at each start, and keeps the rows that mirror something else level with it: the tunnel and the
// load order are chosen in Settings and the content blocker in the Extensions page, and the registry only reads them.
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { DEFAULT_LOAD_ORDER, parseLoadOrder } from '../../protocols/resolution/load-order.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { SubsystemContext } from '../registry.js'
import { describeBuiltins } from './builtins/index.js'
import type { BuiltinEnv } from './builtins/index.js'
import { followExtensions } from './builtins/extensions.js'
import type { ExtensionFacts } from './builtins/extensions.js'
import { followLoadOrder } from './builtins/loading.js'
import { followTunnel } from './builtins/tunnels.js'
import type { IntegrationsService } from './integrations-service.js'

/** What the mirrored rows follow. */
export interface MirrorSources {
  readonly settings: {
    readonly get: (key: 'web3.loadOrder' | 'network.route.kind') => unknown
    readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void
  }
  readonly extensions: ExtensionFacts & { readonly onChange: (listener: () => void) => () => void }
}

/** What the sources describe from: this process, the extensions it has and the modules it defines. */
export function builtinEnvFor (ctx: Pick<SubsystemContext, 'privateSession' | 'extensions' | 'integrations'>): BuiltinEnv {
  return {
    privateSession: ctx.privateSession,
    extensions: { list: () => ctx.extensions?.list() ?? [] },
    modules: OFFICIAL_MODULES,
    linkSchemes: () => (ctx.integrations?.entries() ?? []).filter((row) => row.type === 'link-scheme').map((row) => row.key)
  }
}

/** Registers every built-in. Safe to repeat: a row that is there keeps the person's choices. */
export function seedBuiltins (service: IntegrationsService, env: BuiltinEnv): void {
  service.seedBuiltIns(describeBuiltins(env))
}

/** Applies `change` when it would alter a row; a refusal is logged and the registry is left as it was. */
function follow (service: IntegrationsService, change: (entries: readonly IntegrationEntry[]) => RegistryEdit, log: (message: string) => void): void {
  const edit = change(service.entries())
  if (!edit.ok) {
    log(`[integrations] a built-in could not follow its setting: ${edit.reason}`)
    return
  }
  if (JSON.stringify(edit.entries) === JSON.stringify(service.entries())) return
  const result = service.change(change)
  if (!result.ok) log(`[integrations] a built-in could not follow its setting: ${result.reason}`)
}

/** Puts the mirrored rows where their sources say now, and again at each change of a source. Returns the removal. */
export function mirrorBuiltins (service: IntegrationsService, env: BuiltinEnv, sources: MirrorSources, log: (message: string) => void = console.warn): () => void {
  const sync = (): void => {
    const order = sources.settings.get('web3.loadOrder')
    follow(service, followTunnel(sources.settings.get('network.route.kind')), log)
    follow(service, followLoadOrder((typeof order === 'string' ? parseLoadOrder(order) : undefined) ?? DEFAULT_LOAD_ORDER), log)
    follow(service, followExtensions(sources.extensions), log)
  }
  sync()
  const stops = [
    sources.settings.onChange(({ key }) => { if (key === 'web3.loadOrder' || key === 'network.route.kind') sync() }),
    // An extension that appears gets its row; one that goes leaves it off.
    sources.extensions.onChange(() => { seedBuiltins(service, env); sync() })
  ]
  return () => { for (const stop of stops) stop() }
}
