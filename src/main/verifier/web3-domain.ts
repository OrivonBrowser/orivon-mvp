// What the Settings page may ask about the Ethereum light client: how it is
// doing, in words, and whether it is switched on. The switch applies at once. And the order sites load from, which
// the page only reads: it is set in Integrations, under Loading.
import type { LoadRow } from '../../protocols/resolution/load-order.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import type { LightClientView } from './status-view.js'

/** One source of the load order as Settings summarises it: the row, its mode and the name it goes by. */
export interface LoadOrderFact extends LoadRow {
  readonly name: string
}

export interface Web3Deps {
  /** The sources a name loads from, in the person's order. */
  readonly loadOrder: () => readonly LoadOrderFact[]
  readonly view: () => LightClientView
  /** What the person has chosen now. */
  readonly enabled: () => boolean
  /** Switched off from outside the browser, whatever is chosen here. */
  readonly forcedOff: () => boolean
}

export function web3Domain (deps: Web3Deps): InternalDomain {
  return {
    pages: ['settings'],
    handle: (command) => {
      const type = typeof command === 'object' && command !== null ? (command as { type?: unknown }).type : undefined
      if (type !== 'status') return undefined
      return { view: deps.view(), enabled: deps.enabled(), forcedOff: deps.forcedOff(), loadOrder: deps.loadOrder() }
    }
  }
}
