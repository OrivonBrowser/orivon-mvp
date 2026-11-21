// How the Ethereum light client is doing, in the words main gives, kept in step
// as it changes while the page is open. The page only reads it.
import type { LightClientView } from '../../../main/verifier/status-view.js'
import type { SummaryRow } from '../shared/load-order-model.js'
import type { OrivonInternal } from '../shared/bridge.js'

interface Status {
  readonly view: LightClientView
  readonly enabled: boolean
  readonly forcedOff: boolean
  /** The sources a name loads from, in the person's order: set in Integrations, only read here. */
  readonly loadOrder?: readonly SummaryRow[]
}

export class Web3State {
  status: Status | null = null
  /** The load order as main last said it; none until the page has read it. */
  loadOrder: readonly SummaryRow[] = []

  constructor (private readonly bridge: OrivonInternal) {}

  async load (): Promise<void> {
    this.status = await this.bridge.request('web3', { type: 'status' }) as Status
    this.loadOrder = this.status.loadOrder ?? []
  }

  /** The light client changed while the page is open. True when this was for it. */
  handle (topic: string, payload: unknown): boolean {
    if (topic === 'web3.loadOrder') {
      this.loadOrder = Array.isArray(payload) ? payload as SummaryRow[] : []
      return true
    }
    if (topic !== 'web3.changed' || this.status === null) return false
    this.status = { ...this.status, view: payload as LightClientView }
    return true
  }
}
