// What the Settings page may ask about the Web3 section: how the Gnosis Chain light client and the nodes are
// doing, in words, and the order sites load from, which the page only reads: it is set in Integrations, under Loading.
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
}

export function web3Domain (deps: Web3Deps): InternalDomain {
  return {
    pages: ['settings'],
    handle: (command) => {
      const type = typeof command === 'object' && command !== null ? (command as { type?: unknown }).type : undefined
      if (type !== 'status') return undefined
      return { view: deps.view(), loadOrder: deps.loadOrder() }
    }
  }
}
