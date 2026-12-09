// What the person sees of storage on Swarm: the node's state, the batches it already holds with their room and end, and the uploads the browser is making.
// Nothing here buys storage or touches a key: the browser's own node holds the batches that were bought on it earlier, and the page only reads them.
import { batchStateOf, daysLeftWords, effectiveBytes, fillOf, parseStamps, sizeWords, stateWords } from '../../protocols/swarm-node/storage-plan.js'
import type { BatchState, Stamp } from '../../protocols/swarm-node/storage-plan.js'
import type { LocalNodeState } from '../../protocols/local-node/protocol.js'
import { nodeUnreadyWords } from '../../protocols/swarm-node/protocol.js'

/** A request to a server on this computer: the node's API. The caller bounds each with a signal. */
export type LoopbackFetch = (url: string, init?: { readonly method?: string, readonly body?: string, readonly signal?: AbortSignal }) => Promise<Response>

const READ_TIMEOUT_MS = 10_000
const LISTED_BATCHES = 6

export interface StorageNode {
  readonly ensure: () => Promise<LocalNodeState>
  readonly state: () => LocalNodeState
  readonly endpoint: () => string
}

export interface StorageDeps {
  readonly node: StorageNode
  /** Asks the node's API (a loopback address); the caller bounds each request with a signal. */
  readonly fetch: LoopbackFetch
  /** The view changed: a page showing it reads it again. */
  readonly changed: () => void
  /** The uploads the browser is making or has just made; none when nothing publishes. */
  readonly uploads?: () => readonly UploadView[]
}

export interface BatchView {
  readonly state: BatchState
  readonly words: string
  readonly holds: string
  readonly used: string
  readonly left: string
}

/** An upload to Swarm as Settings shows it: words and sizes, never a content id, a reference or a batch. */
export interface UploadView {
  readonly phase: 'sending' | 'paused' | 'done' | 'failed'
  readonly words: string
  /** The site the folder belongs to, when it has one. */
  readonly site: string | undefined
  readonly bytes: number
  readonly files: number
}

export interface StorageView {
  readonly node: LocalNodeState['state']
  readonly nodeWhy?: string
  /** Why the node was not ready when the person last asked to start it, in words. */
  readonly problem?: string
  readonly batches: readonly BatchView[]
  /** The uploads under way and those that just ended, newest first. */
  readonly uploads: readonly UploadView[]
}

export interface StorageReading {
  readonly batch: BatchState
}

export interface SwarmStorage {
  readonly view: () => StorageView
  /** Starts the node when nothing has. */
  readonly start: () => Promise<StorageView>
  /** Reads the batches again. */
  readonly read: () => Promise<StorageView>
  readonly reading: () => StorageReading
}

const RANK: Readonly<Record<BatchState, number>> = { usable: 0, 'nearly-full': 1, 'nearly-expired': 2, waiting: 3, full: 4, rejected: 5, expired: 6, none: 7 }

/** The batch that stands for the rest in a report: the best one there is. */
export function leadState (stamps: readonly Stamp[]): BatchState {
  let lead: BatchState = 'none'
  for (const stamp of stamps) {
    const state = batchStateOf(stamp)
    if (RANK[state] < RANK[lead]) lead = state
  }
  return lead
}

function batchView (stamp: Stamp): BatchView {
  const state = batchStateOf(stamp)
  const fill = Math.round(fillOf(stamp) * 100)
  return { state, words: stateWords(state), holds: `Holds about ${sizeWords(effectiveBytes(stamp.depth))}`, used: `${String(fill)}% of its fullest part used`, left: daysLeftWords(stamp.ttlSeconds) }
}

const whyOf = (node: LocalNodeState): string | undefined => node.state === 'failed' || node.state === 'off' ? node.reason : undefined

export function createSwarmStorage (deps: StorageDeps): SwarmStorage {
  let stamps: readonly Stamp[] = []
  let problem: string | undefined

  function view (): StorageView {
    const node = deps.node.state()
    const why = whyOf(node)
    return {
      node: node.state,
      ...(why === undefined ? {} : { nodeWhy: why }),
      ...(problem === undefined ? {} : { problem }),
      batches: stamps.slice(0, LISTED_BATCHES).map(batchView),
      uploads: deps.uploads?.() ?? []
    }
  }

  async function readBatches (): Promise<void> {
    try {
      const response = await deps.fetch(`${deps.node.endpoint()}/stamps`, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) })
      if (response.ok) stamps = parseStamps(await response.json())
    } catch {
      // The node is not answering: the list stays as it was, and the node's own state says why.
    }
  }

  async function read (): Promise<StorageView> {
    if (deps.node.state().state === 'ready') await readBatches()
    deps.changed()
    return view()
  }

  return {
    view,
    read,
    reading: () => ({ batch: leadState(stamps) }),
    async start () {
      problem = nodeUnreadyWords(await deps.node.ensure())
      return await read()
    }
  }
}
