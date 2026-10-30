// The asks the verifier host makes for a local node (`node-wanted`) and the answer main gives each: the node's state. Asks that arrive
// while one is being answered share its answer, each told it: the host asks on every mount and every few seconds of reading.

import type { NodeNotice } from '../../protocols/verifier-host/protocol.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'

export interface NodeAsks {
  /** The host wants the node `name` ready: it is started if it is not, and the host is told its state once it is. */
  readonly wanted: (name: string) => void
  /** Tells the host what the node `name` is doing; it holds a mount that reads from the node on the answer. */
  readonly tell: (name: string, node: LocalNodeSubsystem) => void
}

export function createNodeAsks (nodes: ReadonlyMap<string, LocalNodeSubsystem>, send: (notice: NodeNotice) => void): NodeAsks {
  const asking = new Map<string, Promise<unknown>>()
  function tell (name: string, node: LocalNodeSubsystem): void {
    const state = node.state()
    send({ type: 'node', node: name, state: state.state, ...(state.state === 'off' && state.reason !== undefined && { reason: state.reason }), ...(state.state === 'failed' && { reason: state.reason }) })
  }
  return {
    tell,
    wanted (name) {
      const node = nodes.get(name)
      if (node === undefined) return
      let pending = asking.get(name)
      if (pending === undefined) {
        pending = node.ensure().finally(() => { asking.delete(name) })
        asking.set(name, pending)
      }
      pending.then(() => { tell(name, node) }, (error: unknown) => { console.error(`[verifier] could not ask for the ${name}:`, error) })
    }
  }
}
