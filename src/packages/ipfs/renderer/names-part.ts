// What the IPFS package page knows of the names pages read: the view main last gave (the person's switch, how many names are kept and whether the IPFS node is in use).
// Main alone keeps the names and holds the setting; this part only asks and shows.
import type { NamesView } from '../main/names-domain.js'
import type { OrivonInternal } from '../../../renderer/pages/shared/bridge.js'
import type { SettingsPart } from '../../../renderer/pages/settings/settings-parts.js'

const isView = (reply: unknown): reply is NamesView => typeof reply === 'object' && reply !== null && typeof (reply as NamesView).keep === 'boolean' && typeof (reply as NamesView).kept === 'number' && typeof (reply as NamesView).nodeInUse === 'boolean'

export class NamesPart implements SettingsPart {
  /** Null until main has answered. */
  view: NamesView | null = null

  constructor (private readonly bridge: OrivonInternal, private readonly notify: () => void) {}

  async load (): Promise<void> {
    const reply = await this.bridge.request('names', { type: 'view' })
    if (isView(reply)) this.view = reply
  }

  handle (topic: string, payload: unknown): boolean {
    if (topic !== 'names.changed') return false
    if (isView(payload)) { this.view = payload; this.notify() }
    return true
  }

  /** Asks main to turn the keeping on or off; the page shows what main answers. */
  async keep (on: boolean): Promise<void> {
    try {
      const reply = await this.bridge.request('names', { type: 'keep', on })
      if (isView(reply)) this.view = reply
    } catch {
      // The switch is drawn again from the last view main gave.
    }
    this.notify()
  }
}
