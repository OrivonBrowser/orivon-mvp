// The asks the verifier host makes for a local node (`node-wanted`) and the answer main gives each: the node's state. Asks that arrive
// while one is being answered share its answer, each told it: the host asks on every mount and every few seconds of reading.

import type { NodeNotice } from '../../protocols/verifier-host/protocol.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'
import { noticeOf } from './node-notices.js'

export interface NodeAsks {
  /** The host wants the node `name` ready: it is started if it is not, and the host is told its state once it is. */
  readonly wanted: (name: string) => void
}

export function createNodeAsks (nodeOf: (name: string) => LocalNodeSubsystem | undefined, send: (notice: NodeNotice) => void): NodeAsks {
  const asking = new Map<string, Promise<unknown>>()
  return {
    wanted (name) {
      const node = nodeOf(name)
      if (node === undefined) return
      let pending = asking.get(name)
      if (pending === undefined) {
        pending = node.ensure().finally(() => { asking.delete(name) })
        asking.set(name, pending)
      }
      pending.then(() => { send(noticeOf(name, node)) }, (error: unknown) => { console.error(`[verifier] could not ask for the ${name}:`, error) })
    }
  }
}
