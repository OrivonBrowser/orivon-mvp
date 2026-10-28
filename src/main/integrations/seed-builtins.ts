// Registers the built-ins at each start, and keeps the rows that mirror something else level with it: the tunnel and the
// load order are chosen in Settings and the content blocker in the Extensions page, and the registry only reads them. The default
// search engine is chosen in either place: Settings, which the registry follows, or the registry, which writes Settings.
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { DEFAULT_LOAD_ORDER, parseLoadOrder } from '../../protocols/resolution/load-order.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { describeBuiltins } from './builtins/index.js'
import type { BuiltinEnv } from './builtins/index.js'
import { followExtensions } from './builtins/extensions.js'
import type { ExtensionFacts } from './builtins/extensions.js'
import { followLoadOrder } from './builtins/loading.js'
import { chosenInRegistry, defaultRowId, followSearch, settingsFor } from './builtins/search.js'
import { followTunnel } from './builtins/tunnels.js'
import type { IntegrationsService } from './integrations-service.js'

type SearchKey = 'search.mode' | 'search.engine' | 'search.web3Engine'
const SEARCH_KEYS: ReadonlySet<string> = new Set<SearchKey>(['search.mode', 'search.engine', 'search.web3Engine'])

/** What the mirrored rows follow. */
export interface MirrorSources {
  readonly settings: {
    readonly get: (key: 'web3.loadOrder' | 'network.route.kind' | SearchKey) => unknown
    /** Absent, a default made in the registry is not written to Settings. */
    readonly set?: (key: SearchKey, value: string) => void
    readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void
  }
  readonly extensions: ExtensionFacts & { readonly onChange: (listener: () => void) => () => void }
}

/** What the sources describe from: the modules this build defines, and the schemes the registry already holds a row for. */
export function builtinEnv (service?: Pick<IntegrationsService, 'entries'>): BuiltinEnv {
  return {
    modules: OFFICIAL_MODULES,
    linkSchemes: () => (service?.entries() ?? []).filter((row) => row.type === 'link-scheme').map((row) => row.key)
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
export function mirrorBuiltins (service: IntegrationsService, sources: MirrorSources, log: (message: string) => void = console.warn): () => void {
  const { settings } = sources
  let seenDefault: string | undefined
  let writing = false
  let following = false
  /** A default the person made in the registry is written to Settings; otherwise the registry follows Settings. */
  const syncSearch = (): void => {
    // The change this makes to the registry is not a choice made in it.
    if (following) return
    const chosen = chosenInRegistry(service.entries(), seenDefault)
    if (chosen !== undefined && settings.set !== undefined) {
      seenDefault = chosen.id
      const { mode, key, engine } = settingsFor(chosen)
      // The two writes are one choice: the registry does not follow Settings between them.
      writing = true
      try {
        settings.set(key, engine)
        settings.set('search.mode', mode)
      } finally {
        writing = false
      }
      return
    }
    following = true
    try {
      follow(service, followSearch({ mode: settings.get('search.mode'), web3Engine: settings.get('search.web3Engine'), engine: settings.get('search.engine') }), log)
    } finally {
      following = false
    }
    seenDefault = defaultRowId(service.entries())
  }
  const sync = (): void => {
    if (writing) return
    const order = sources.settings.get('web3.loadOrder')
    follow(service, followTunnel(sources.settings.get('network.route.kind')), log)
    follow(service, followLoadOrder((typeof order === 'string' ? parseLoadOrder(order) : undefined) ?? DEFAULT_LOAD_ORDER), log)
    follow(service, followExtensions(sources.extensions), log)
    syncSearch()
  }
  sync()
  const stops = [
    sources.settings.onChange(({ key }) => { if (key === 'web3.loadOrder' || key === 'network.route.kind' || SEARCH_KEYS.has(key)) sync() }),
    // An extension that appears turns its row on; one that goes leaves it off.
    sources.extensions.onChange(sync),
    // A row the registry itself changed (an uninstalled tunnel hands the active place on) is put back where its setting says.
    service.onChange(sync)
  ]
  return () => { for (const stop of stops) stop() }
}
