// Which node a call goes to. The choice is read once, when the call begins, and the call keeps it to its end. A person who chose their own node and
// has none this process can ask (feeds still run on the browser's node: the node the person named is kept by the Swarm node's page, which uploads through it), or whose node cannot be asked, is told so: the call never falls back to the browser's own node, because that would spend storage
// the person did not mean to.

import type { NodeApi } from './node-api.js'
import { NODE_WORDS } from './own-node/words.js'
import type { NodeTarget, PublisherDeps } from './ports.js'
import { unavailable } from './words.js'

/** What a call of this process's publisher reaches when the person chose a node of their own: this process makes feeds through the browser's node only, so nothing is asked and nothing is sent. `ready` answers first, in words. */
const NONE_NAMED: NodeApi = {
  stamps: async () => ({ ok: false }),
  upload: async () => ({ ok: false, because: 'unreachable' }),
  postUpdate: async () => ({ ok: false, because: 'unreachable' }),
  feedManifest: async () => ({ ok: false, because: 'unreachable' }),
  updateExists: async () => { return unavailable(NODE_WORDS.browserNodeOnly) },
  feedHint: async () => undefined
}

export function targetOf (deps: Pick<PublisherDeps, 'node' | 'nodeReady' | 'chosen' | 'own'>): NodeTarget {
  if ((deps.chosen?.() ?? 'builtin') !== 'own') return { kind: 'builtin', node: deps.node, ready: deps.nodeReady, network: 'swarm', shown: undefined }
  const own = deps.own?.()
  if (own === undefined) return { kind: 'own', node: NONE_NAMED, ready: async () => NODE_WORDS.browserNodeOnly, network: 'swarm-own', shown: undefined }
  return { kind: 'own', node: own.node, ready: own.ready, network: 'swarm-own', shown: own.shown }
}
