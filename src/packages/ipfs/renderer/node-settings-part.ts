// What the IPFS package page knows of the node's settings: the values main last gave, and the words it refused the last change with. Main alone checks a value; this
// part only asks and shows.
import type { NodeSetting } from '../../../main/announce/node-settings-hook.js'
import type { OrivonInternal } from '../../../renderer/pages/shared/bridge.js'
import type { SettingsPart } from '../../../renderer/pages/settings/settings-parts.js'
import type { NodeValues } from '../main/node-settings/node-settings.js'

function viewOf (reply: unknown): NodeValues | undefined {
  const view = typeof reply === 'object' && reply !== null ? (reply as { view?: unknown }).view ?? reply : undefined
  const { lookupService, publishRelay, keepAnnounced } = (view ?? {}) as Partial<Record<keyof NodeValues, unknown>>
  return typeof lookupService === 'boolean' && typeof publishRelay === 'string' && typeof keepAnnounced === 'boolean' ? { lookupService, publishRelay, keepAnnounced } : undefined
}

export class NodeSettingsPart implements SettingsPart {
  /** Null until main has answered. */
  view: NodeValues | null = null
  /** What main refused the last change with, by the setting it was for. */
  problem: { readonly setting: NodeSetting, readonly reason: string } | undefined

  constructor (private readonly bridge: OrivonInternal, private readonly notify: () => void) {}

  async load (): Promise<void> {
    this.view = viewOf(await this.bridge.request('nodeSettings', { type: 'view' })) ?? this.view
  }

  handle (topic: string, payload: unknown): boolean {
    if (topic !== 'nodeSettings.changed') return false
    const view = viewOf(payload)
    if (view !== undefined) { this.view = view; this.notify() }
    return true
  }

  /** Asks main to keep `value` for `setting`; the answer is shown whichever way it went. */
  async set (setting: NodeSetting, value: unknown): Promise<void> {
    this.problem = undefined
    try {
      const reply = await this.bridge.request('nodeSettings', { type: 'set', setting, value })
      const view = (reply as { ok?: unknown } | undefined)?.ok === true ? viewOf(reply) : undefined
      if (view !== undefined) this.view = view
      else this.problem = { setting, reason: typeof (reply as { reason?: unknown } | undefined)?.reason === 'string' ? (reply as { reason: string }).reason : 'the browser did not take it' }
    } catch {
      this.problem = { setting, reason: 'the browser did not answer' }
    }
    this.notify()
  }
}
