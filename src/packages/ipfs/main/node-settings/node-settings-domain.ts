// What the IPFS package's page may ask about the node's settings: how they read now, and change one. A command that is not one of these two, or names a setting the node
// does not have, is not answered, as every internal domain does for a shape it does not know.
import type { NodeSetting } from '../../../../main/announce/node-settings-hook.js'
import type { InternalDomain } from '../../../../main/pages/internal-ipc.js'
import { NODE_DEFAULTS } from './node-settings.js'
import type { InstalledNodeSettings, NodeValues } from './node-settings.js'

export interface NodeSettingsDomainDeps {
  /** Undefined until the standards have started; the page is then told the defaults. */
  readonly settings: () => InstalledNodeSettings | undefined
  /** Tells the open pages the settings changed. */
  readonly changed: (view: NodeValues) => void
}

const SETTINGS: readonly string[] = ['lookupService', 'relay', 'announce'] satisfies readonly NodeSetting[]

function fieldsOf (command: unknown): { type?: unknown, setting?: unknown, value?: unknown } {
  return typeof command === 'object' && command !== null ? command as { type?: unknown, setting?: unknown, value?: unknown } : {}
}

export function nodeSettingsDomain ({ settings, changed }: NodeSettingsDomainDeps): InternalDomain {
  return {
    pages: ['package-gui'],
    handle: async (command) => {
      const { type, setting, value } = fieldsOf(command)
      const held = settings()
      if (type === 'view') return { ok: true, view: held?.view() ?? NODE_DEFAULTS }
      if (type !== 'set' || typeof setting !== 'string' || !SETTINGS.includes(setting)) return undefined
      if (held === undefined) return { ok: false, reason: 'the browser is still starting' }
      if (!held.set(setting as NodeSetting, value)) return { ok: false, reason: 'that is not a value this setting takes' }
      const view = held.view()
      changed(view)
      return { ok: true, view }
    }
  }
}
