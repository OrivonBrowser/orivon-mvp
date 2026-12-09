// A publisher over fakes: a node that records what it is sent, a sheet the test answers, and a real feed-key store over a fake keyring. Each test builds its own, so
// nothing is shared between them.

import { expect, vi } from 'vitest'
import type { AnsweredByMode } from '../../../../../standards/agent-modes.js'
import { feedUpdateAddress } from '../../../../../protocols/swarm/chunk.js'
import type { SignedUpdate } from '../../../../../protocols/swarm/feed-update.js'
import type { Stamp } from '../../../../../protocols/swarm-node/storage-plan.js'
import { YesBook } from '../../../../../main/announce/yes-book.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import type { QuestionResult, QuestionSpec } from '../../../../../main/shell/question/question-spec.js'
import { createFeedKeys } from '../../../publisher/feed-keys.js'
import type { FeedKeys, FeedVault } from '../../../publisher/feed-keys.js'
import type { NodeApi, Posted, PostedReference, UploadRequest } from '../../../publisher/node-api.js'
import type { NodeKind, PublishCall, PublisherDeps } from '../../../publisher/ports.js'
import { createSwarmPublisher } from '../../../publisher/publisher.js'
import { SwarmPublishStats } from '../../../publisher/stats.js'
import { createConfirm } from '../confirm.js'
import { createNotifier } from '../notifier.js'
import { NOT_NOW, PUBLISH } from '../yes-sheet.js'
import { fail } from '../../../../../broker/errors.js'
import { useErrorMakers } from '../../../publisher/words.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'

useErrorMakers({ refusal: (reason) => fail('invalid', reason), unavailable: (words) => fail('unavailable', words), denied: (words) => fail('denied', words) })

export const BATCH = 'ab'.repeat(32)
export const REFERENCE = 'ef'.repeat(32)
export const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
export const SITE = 'code:https://garden.example'
export const DAY = 86_400
/** How the node the person named is shown on the sheet. */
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
  stampsBecause: 'unauthorized' | undefined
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
  readonly yes: YesBook
  readonly stats: SwarmPublishStats
  readonly asked: QuestionSpec[]
  readonly clock: { now: number }
  /** What the next sheet is answered with: Publish by default. */
  answer: number
  nodeWords: string | undefined
  chosen: NodeKind
  ownNamed: boolean
  ownWords: string | undefined
  retirements: number
  /** What the person's mode answers in the person's place: nothing by default. */
  answeredBy: AnsweredByMode | undefined
  /** Runs when a sheet is put to the person, before it is answered. */
  onAsk: ((spec: QuestionSpec) => void) | undefined
  /** A sheet that cannot be shown: the question rejects. */
  askFails: boolean
}

export interface KitOptions {
  readonly vault?: FeedVault
  readonly yes?: YesBook
  readonly node?: FakeNode
  readonly ownNode?: FakeNode
}

export function kit (options: KitOptions = {}): Kit {
  const node = options.node ?? fakeNode()
  const ownNode = options.ownNode ?? fakeNode()
  const vault = options.vault ?? createCredentialVault({ path: '/nonexistent/never-written.json', storage: createFakeKeyring() })
  const feeds = createFeedKeys(vault)
  const yes = options.yes ?? new YesBook()
  const clock = { now: 1_700_000_000_000 }
  const stats = new SwarmPublishStats(() => {}, () => state.chosen)
  const state: Kit = {
    publisher: undefined as unknown as Kit['publisher'],
    node, ownNode, feeds, vault, yes, stats, asked: [], clock,
    answer: PUBLISH,
    nodeWords: undefined,
    chosen: 'builtin',
    ownNamed: true,
    ownWords: undefined,
    retirements: 0,
    answeredBy: undefined,
    onAsk: undefined,
    askFails: false
  }
  const ask = async (_sender: number | undefined, spec: QuestionSpec): Promise<QuestionResult> => {
    state.asked.push(spec)
    state.onAsk?.(spec)
    if (state.askFails) throw new Error('the panel could not be shown')
    return state.answer === NOT_NOW ? { response: NOT_NOW, checkboxChecked: false } : { response: state.answer, checkboxChecked: false, clicked: true }
  }
  const now = (): number => clock.now
  const confirm = createConfirm({
    ask, yes, stats,
    answeredByMode: (caller, question) => state.answeredBy?.(caller, question) ?? false,
    retirementsOf: () => state.retirements
  })
  const deps: PublisherDeps = {
    node,
    nodeReady: async () => state.nodeWords,
    chosen: () => state.chosen,
    own: () => state.ownNamed ? { node: ownNode, ready: async () => state.ownWords, shown: OWN_SHOWN } : undefined,
    ...confirm,
    notify: createNotifier({ ask, now, stats }),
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

/** Notes `references` as ones SITE got from a finished upload, so a feed may be pointed at them with no question. */
export async function uploadedBefore (k: Pick<Kit, 'feeds'>, ...references: string[]): Promise<void> {
  for (const reference of references) expect(await k.feeds.noteUploaded(SITE, reference)).toBe(true)
}
