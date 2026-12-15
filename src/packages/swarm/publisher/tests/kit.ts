// A publisher over fakes: a node that records what it is sent and a real feed-key store over a fake keyring. The person's yes to a feed update is the browser's gate, asked before the call
// reaches the publisher, so none is asked here. Each test builds its own, so nothing is shared between them.

import { vi } from 'vitest'
import { feedUpdateAddress } from '../../../../protocols/swarm/chunk.js'
import type { SignedUpdate } from '../../../../protocols/swarm/feed-update.js'
import type { Stamp } from '../../node-protocol/storage-plan.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createFeedKeys } from '../feed-keys.js'
import type { FeedKeys, FeedVault } from '../feed-keys.js'
import type { NodeApi, Posted, PostedReference, UploadRequest } from '../node-api.js'
import type { NodeKind, PublishCall, PublisherDeps } from '../ports.js'
import { createSwarmPublisher } from '../publisher.js'
import { SwarmPublishStats } from '../stats.js'
import { fail } from '../../../../broker/errors.js'
import { useErrorMakers } from '../words.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'

useErrorMakers({ refusal: (reason) => fail('invalid', reason), unavailable: (words) => fail('unavailable', words) })

export const BATCH = 'ab'.repeat(32)
export const REFERENCE = 'ef'.repeat(32)
export const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
export const SITE = 'code:https://garden.example'
export const DAY = 86_400
/** How the node the person named is shown. */
export const OWN_SHOWN = 'http://192.168.1.20:1633'

export const stamp = (over: Partial<Stamp> = {}): Stamp => ({ batchId: BATCH, usable: true, propagating: false, exists: true, depth: 20, bucketDepth: 16, utilization: 0, ttlSeconds: 41 * DAY, ...over })

export const call = (over: Partial<PublishCall> = {}): PublishCall => ({ caller: SITE, origin: 'garden.example', sender: 1, ms: 60_000, signal: new AbortController().signal, ...over })

export interface FakeNode extends NodeApi {
  readonly uploads: UploadRequest[]
  readonly updates: Array<{ readonly update: SignedUpdate, readonly batchId: string }>
  readonly manifests: Array<{ readonly owner: string, readonly topic: string, readonly batchId: string }>
  stampsNow: Stamp[]
  stampsOk: boolean
  /** Why the next listing fails when `stampsOk` is false: a node that refuses the token says so. */
  stampsBecause: 'unauthorized' | 'token-unread' | undefined
  /** How the next upload ends; the default is a reference. A promise the test settles holds the upload open. */
  uploadAnswer: () => Promise<PostedReference>
  updateAnswer: () => Promise<Posted>
  manifestAnswer: () => Promise<PostedReference>
  /** The updates the network holds, by address. */
  readonly held: Set<string>
  existsThrows: boolean
  hint: bigint | undefined
}

export function fakeNode (): FakeNode {
  const node: FakeNode = {
    uploads: [],
    updates: [],
    manifests: [],
    stampsNow: [stamp()],
    stampsOk: true,
    stampsBecause: undefined,
    held: new Set(),
    existsThrows: false,
    hint: undefined,
    uploadAnswer: async () => ({ ok: true, reference: REFERENCE }),
    updateAnswer: async () => ({ ok: true }),
    manifestAnswer: async () => ({ ok: true, reference: 'aa'.repeat(32) }),
    async stamps () { return node.stampsOk ? { ok: true, stamps: node.stampsNow } : { ok: false, ...(node.stampsBecause === undefined ? {} : { because: node.stampsBecause }) } },
    async upload (request) { node.uploads.push(request); return await node.uploadAnswer() },
    async postUpdate (update, batchId) {
      node.updates.push({ update, batchId })
      const ended = await node.updateAnswer()
      if (ended.ok) node.held.add(update.address)
      return ended
    },
    async feedManifest (owner, topic, batchId) { node.manifests.push({ owner, topic, batchId }); return await node.manifestAnswer() },
    async updateExists (owner, topic, index) {
      if (node.existsThrows) throw new Error('the node could not say')
      return node.held.has(feedUpdateAddress(owner, topic, index))
    },
    async feedHint () { return node.hint }
  }
  return node
}

export interface Kit {
  readonly publisher: ReturnType<typeof createSwarmPublisher>
  readonly node: FakeNode
  /** The node the person named: reached only while `chosen` is `'own'` and `ownNamed` is set. */
  readonly ownNode: FakeNode
  readonly feeds: FeedKeys
  readonly vault: FeedVault
  readonly stats: SwarmPublishStats
  readonly clock: { now: number }
  nodeWords: string | undefined
  chosen: NodeKind
  ownNamed: boolean
  ownWords: string | undefined
}

export interface KitOptions {
  readonly vault?: FeedVault
  readonly node?: FakeNode
  readonly ownNode?: FakeNode
}

export function kit (options: KitOptions = {}): Kit {
  const node = options.node ?? fakeNode()
  const ownNode = options.ownNode ?? fakeNode()
  const vault = options.vault ?? createCredentialVault({ path: '/nonexistent/never-written.json', storage: createFakeKeyring() })
  const feeds = createFeedKeys(vault)
  const clock = { now: 1_700_000_000_000 }
  const stats = new SwarmPublishStats(() => {}, () => state.chosen)
  const state: Kit = {
    publisher: undefined as unknown as Kit['publisher'],
    node, ownNode, feeds, vault, stats, clock,
    nodeWords: undefined,
    chosen: 'builtin',
    ownNamed: true,
    ownWords: undefined
  }
  const now = (): number => clock.now
  const deps: PublisherDeps = {
    node,
    nodeReady: async () => state.nodeWords,
    chosen: () => state.chosen,
    own: () => state.ownNamed ? { node: ownNode, ready: async () => state.ownWords, shown: OWN_SHOWN } : undefined,
    feeds, stats,
    now
  }
  ;(state as { publisher: Kit['publisher'] }).publisher = createSwarmPublisher(deps)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  return state
}

/** A promise a test settles from outside. */
export function gate<T> (): { promise: Promise<T>, open: (value: T) => void } {
  let open: (value: T) => void = () => {}
  const promise = new Promise<T>((resolve) => { open = resolve })
  return { promise, open }
}
