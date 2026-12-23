// Keeps shell listeners and the verifier host in step with a local node: the shell is told on every change, and the host is put to sleep when the node's endpoint moves.

import { announceNodeStarting } from './node-signals.js'
import type { NodeReads } from './node-signals.js'
import type { PageNode } from './page-node.js'

/** What puts the host to sleep so its next start fixes the new endpoint. */
export interface NodeHost {
  idle: () => void
}

/** Calls `changed` on every change of `node`, and sleeps `host` when the node's port is renewed: the host holds the endpoint from its start. Returns what stops it. */
export function followNode (node: PageNode, host: NodeHost, changed: () => void, known: { readonly name: string, readonly reads: NodeReads | undefined }): () => void {
  const stopChange = node.onChange(() => {
    announceNodeStarting(known.name, node.state().state === 'starting', known.reads)
    changed()
  })
  const stopEndpoint = node.onEndpointChange(() => { host.idle() })
  return () => {
    stopChange()
    announceNodeStarting(known.name, false, known.reads)
    stopEndpoint()
  }
}
