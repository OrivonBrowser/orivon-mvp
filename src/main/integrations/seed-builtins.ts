// Registers the built-ins at each start, and keeps the rows that mirror something else level with it: the tunnel is chosen in
// Settings, and the registry only reads it. The default search engine is chosen in either place: Settings, which the registry
// follows, or the registry, which writes Settings. The light client is switched in either place too, with no Settings control left:
// its row is the switch a person has, and the setting every reader of the client follows is written from it. An earlier version's "off"
// is taken into the row once, and never written back: the row's own setting is the only one a change of the row writes.
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { isEngineRow } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { describeBuiltins } from './builtins/index.js'
import type { BuiltinEnv } from './builtins/index.js'
import { chosenInRegistry, defaultRowId, followSearch, migratedEngineChoices, settingsFor } from './builtins/search.js'
import { NODE_SWITCH_SETTING, followNodeSwitch, nodeRowsOn } from './builtins/network-nodes.js'
import type { NodeSwitch } from './builtins/network-nodes.js'
import { followTunnel } from './builtins/tunnels.js'
import type { IntegrationsService } from './integrations-service.js'
import type { PreinstalledAdd } from './preinstalled-adds.js'

type SearchKey = 'search.mode' | 'search.engine' | 'search.web3Engine'
const SEARCH_KEYS: ReadonlySet<string> = new Set<SearchKey>(['search.mode', 'search.engine', 'search.web3Engine'])

/** What the mirrored rows follow. */
export interface MirrorSources {
  readonly settings: {
    readonly get: (key: 'network.route.kind' | SearchKey) => unknown
    /** Absent, a default made in the registry is not written to Settings. */
    readonly set?: (key: SearchKey, value: string) => void
    readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void
  }
  /** The light client: the setting every reader of the client follows, and an earlier version's "off" the row takes once. Absent, its row is left as it is. */
  readonly lightClient?: NodeSwitch
  /** The sites the build adds at a profile's first start: a short engine id an older profile holds is read against them, so it holds before their rows are there. Absent, the short ids are left as they are. */
  readonly preinstalled?: readonly PreinstalledAdd[]
}

/** What the sources describe from: the modules this build defines, the schemes the registry already holds a row for, and the namespaces it holds a name resolver for. */
export function builtinEnv (service?: Pick<IntegrationsService, 'entries'>): BuiltinEnv {
  return {
    modules: OFFICIAL_MODULES,
    linkSchemes: () => (service?.entries() ?? []).filter((row) => row.type === 'link-scheme').map((row) => row.key),
    nameKeys: () => (service?.entries() ?? []).filter((row) => row.type === 'name-resolution' && !isEngineRow(row)).map((row) => row.key)
  }
}

/** Registers every built-in. Safe to repeat: a row that is there keeps the person's choices. */
export function seedBuiltins (service: IntegrationsService, env: BuiltinEnv): void {
  service.seedBuiltIns(describeBuiltins(env))
}

/**
 * Applies `change` when it would alter a row; a refusal is logged and the registry is left as it was. Judged on the rows the registry keeps, which `change` edits, and not on `entries()`:
 * that reads a row waiting for its publisher as off, so an edit that is the identity on the rows (the setting's tunnel put on while the installed one the person chose is on) would
 * differ from it every time, be made, and be announced, and the announcement is what runs the mirror again.
 */
function follow (service: IntegrationsService, change: (entries: readonly IntegrationEntry[]) => RegistryEdit, log: (message: string) => void): void {
  const outlook = service.wouldChange(change)
  if (!outlook.ok) {
    log(`[integrations] a built-in could not follow its setting: ${outlook.reason}`)
    return
  }
  if (!outlook.changes) return
  const result = service.change(change)
  if (!result.ok) log(`[integrations] a built-in could not follow its setting: ${result.reason}`)
}

const lightRowOn = (service: IntegrationsService): boolean | undefined => nodeRowsOn(service.entries())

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
  /** An engine chosen by its short id, as profiles kept it before an engine's choice was the id of its row, is chosen by the row's id from here, whether or not that row is there yet. */
  const migrateChoices = (): void => {
    if (settings.set === undefined || sources.preinstalled === undefined) return
    const text = (key: SearchKey): string => { const value = settings.get(key); return typeof value === 'string' ? value : '' }
    const changes = migratedEngineChoices({ web3Engine: text('search.web3Engine'), engine: text('search.engine') }, sources.preinstalled)
    if (changes.web3Engine !== undefined) settings.set('search.web3Engine', changes.web3Engine)
    if (changes.engine !== undefined) settings.set('search.engine', changes.engine)
  }
  /** What the row and the setting last agreed on: undefined until the first look at a start. */
  let seenLight: boolean | undefined
  let writingLight = false
  /**
   * The row of the light client and its setting are one switch. At a start the one that is off wins, so a row the person turned off, or a setting they switched off, is never
   * turned on by a start; an earlier version's "off" that the row has not taken is taken then, once. After that a move of the row is the person's, written to the setting, and a
   * move of the setting is followed by the row.
   */
  const syncLightClient = (): void => {
    const { lightClient } = sources
    if (lightClient === undefined || writingLight) return
    const row = lightRowOn(service)
    if (row === undefined) return
    const setting = lightClient.on()
    const put = (on: boolean): void => {
      writingLight = true
      try {
        lightClient.set(on)
      } finally {
        writingLight = false
      }
    }
    let agreed = setting
    if (seenLight === undefined) {
      const earlierOff = lightClient.earlierOff()
      agreed = row && setting && !earlierOff
      if (setting !== agreed) put(agreed)
      // Recorded after the write: a start that stops between the two takes the earlier "off" again, and never leaves it untaken.
      if (earlierOff) lightClient.carried()
    } else if (row !== seenLight && setting === seenLight) {
      agreed = row
      put(agreed)
    }
    seenLight = agreed
    if (row !== agreed) {
      writingLight = true
      try {
        follow(service, followNodeSwitch(agreed), log)
      } finally {
        writingLight = false
      }
      // A registry that refused the change (a file of it cannot be used) holds the row where it was, so the two did not agree: the next look is a start look again, where the one that is off wins,
      // and a refused follow is never read as the person moving the row.
      if (lightRowOn(service) !== agreed) seenLight = undefined
    }
  }
  const sync = (): void => {
    if (writing) return
    follow(service, followTunnel(sources.settings.get('network.route.kind')), log)
    syncSearch()
    syncLightClient()
  }
  migrateChoices()
  sync()
  const stops = [
    sources.settings.onChange(({ key }) => { if (key === 'network.route.kind' || key === NODE_SWITCH_SETTING || SEARCH_KEYS.has(key)) sync() }),
    // A row the registry itself changed (an uninstalled tunnel hands the active place on) is put back where its setting says.
    service.onChange(sync)
  ]
  return () => { for (const stop of stops) stop() }
}
