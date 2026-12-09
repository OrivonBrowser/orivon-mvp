// What the Swarm package page knows of storage on Swarm: the view main last gave (the node's state, the batches it holds, the uploads). The page only asks and shows.
import type { PageStorageView } from '../main/swarm-storage-domain.js'
import type { OrivonInternal } from '../../../renderer/pages/shared/bridge.js'
import type { SettingsPart } from '../../../renderer/pages/settings/settings-parts.js'

interface Private { readonly unavailable: 'private' }

const isPrivate = (reply: unknown): reply is Private => typeof reply === 'object' && reply !== null && (reply as Private).unavailable === 'private'
const isView = (reply: unknown): reply is PageStorageView => typeof reply === 'object' && reply !== null && typeof (reply as PageStorageView).node === 'string' && Array.isArray((reply as PageStorageView).batches)

export class SwarmStoragePart implements SettingsPart {
  /** Null until main has answered. */
  view: PageStorageView | null = null
  /** A private window shows nothing of this computer's node. */
  isPrivate = false
  /** Whether main said the wallet of an earlier version's node was left where it was, because moving it here failed. It stays said for as long as the page is open. */
  earlierWalletLeft = false
  private asked = false

  constructor (private readonly bridge: OrivonInternal, private readonly notify: () => void) {}

  async load (): Promise<void> {
    this.take(await this.bridge.request('swarmStorage', { type: 'view' }))
  }

  /** The section was drawn. The batches are read once then, not when the page opens. */
  shown (): void {
    if (this.asked || this.view === null) return
    this.asked = true
    void this.send({ type: 'read' })
  }

  handle (topic: string, payload: unknown): boolean {
    if (topic !== 'swarmStorage.changed') return false
    if (isView(payload)) { this.view = payload; this.notify() }
    return true
  }

  async send (command: object): Promise<void> {
    try {
      this.take(await this.bridge.request('swarmStorage', command))
    } catch {
      // Main did not answer: the page keeps what it showed.
    }
    this.notify()
  }

  /** The view main holds, read again: an upload moves from sending to paused with no event of its own. */
  async recheck (): Promise<void> { await this.send({ type: 'view' }) }
  async start (): Promise<void> { await this.send({ type: 'start' }) }
  async refresh (): Promise<void> { await this.send({ type: 'read' }) }

  private take (reply: unknown): void {
    if (isPrivate(reply)) { this.isPrivate = true; return }
    if (isView(reply)) {
      this.view = reply
      if ((reply as { earlierWalletLeft?: unknown }).earlierWalletLeft === true) this.earlierWalletLeft = true
    }
  }
}
