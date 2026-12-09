// The publish group of `SWARM_0_4` as the node's page answers it: the folder arrives in pieces (`uploadBegin`, `uploadChunk`), is held in memory for the space of the site that sent it,
// and goes to Swarm as one collection (`upload`), which a site rejoins with `uploadStatus`. The person said yes at the browser's gate before `upload` ran. Feeds are not answered here yet: a call
// is checked for what it may ask (`invalid`) and then says so in words.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { batchView } from '../../../protocols/swarm-node/upload-plan.js'
import { FEED_LABEL, FEED_REFERENCE } from '../publisher/feed-arguments.js'
import { REPLY_MARGIN_MS } from '../publisher/ports.js'
import type { Staging } from '../publisher/staged.js'
import type { NodeApi } from '../publisher/node-api.js'
import type { StagedUpload, StagedUploadDeps } from '../publisher/staged-upload.js'
import { refused, unavailable } from '../publisher/words.js'

export const FEEDS_NOT_HERE = 'Feeds are not answered on this code yet: use SWARM_0_3 for them.'
/** What a call that declares no deadline is given to wait for an upload to end. */
const DEFAULT_CALL_MS = 60_000
const MAX_LISTED = 16

export interface PublishingDeps {
  readonly staging: Staging
  readonly flow: StagedUpload
  /** The browser's own node. */
  readonly node: NodeApi
  /** The node the person chose, as the upload flow reads it: `batches` lists the storage of the node an upload will go to. Absent: the browser's own node always. */
  readonly chosen?: StagedUploadDeps['chosen']
  /** Starts the browser's own node unless it runs; rejects with why it cannot. */
  readonly ensure: () => Promise<unknown>
  readonly touch: () => void
  readonly now: () => number
}

type Call<A extends readonly unknown[], R> = (context: IntegrationCallContext, ...args: A) => Promise<R>

/** What `work` answers within `ms`, or undefined when it has not by then. */
async function within<T> (work: Promise<T>, ms: number): Promise<T | undefined> {
  if (ms <= 0) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, ms) })])
  } finally {
    clearTimeout(timer)
  }
}

const spaceOf = (context: IntegrationCallContext): string => context.partition ?? ''

export function createPublishing (deps: PublishingDeps): {
  readonly uploadBegin: Call<[unknown, unknown], { accepted: boolean }>
  readonly uploadChunk: Call<[unknown, unknown], { received: number }>
  readonly upload: Call<[unknown], unknown>
  readonly uploadStatus: Call<[unknown], unknown>
  readonly batches: Call<[], unknown[]>
  readonly feedCreate: Call<[unknown], never>
  readonly feedUpdate: Call<[unknown, unknown], never>
} {
  const msOf = (context: IntegrationCallContext): number => Number.isFinite(context.deadlineAt) ? Math.max(0, context.deadlineAt - deps.now()) : DEFAULT_CALL_MS + REPLY_MARGIN_MS
  return {
    uploadBegin: async (context, id, total) => {
      const began = deps.staging.begin(spaceOf(context), String(id), Number(total))
      if (began === 'duplicate') return refused()
      deps.touch()
      return { accepted: began === 'accepted' }
    },
    uploadChunk: async (context, id, bytes) => {
      const added = deps.staging.add(spaceOf(context), String(id), bytes as Uint8Array)
      return added.ok ? { received: added.received } : refused()
    },
    upload: async (context, id) => await deps.flow.upload({ space: spaceOf(context), ms: msOf(context) }, String(id)),
    uploadStatus: async (context, id) => await deps.flow.status({ space: spaceOf(context), ms: msOf(context) }, String(id)),
    // The batches of the node an upload goes to, and none when it lists none in the time the call has: a node that is not running, cannot start or cannot be asked has no batch to name, and the person
    // reads why on the package's page. A person who chose a node of their own is told that node's batches, and none while they name none: the browser's own node is never woken or asked for them.
    // A site that finds none is told to open the package either way.
    batches: async (context) => {
      const chosen = deps.chosen?.()
      const listing = (async (): Promise<unknown[]> => {
        let node: NodeApi
        if (chosen?.kind === 'own') {
          if (chosen.handle === undefined) return []
          node = chosen.handle.node
        } else {
          await deps.ensure()
          deps.touch()
          node = deps.node
        }
        const listed = await node.stamps(context.signal)
        if (!listed.ok) return []
        return listed.stamps.map(batchView).filter((view) => view.state !== 'none').slice(0, MAX_LISTED)
          .map((view) => ({ state: view.state, holds: view.capacityBytes, used: view.usedBytes, secondsLeft: view.secondsLeft }))
      })().catch((): unknown[] => [])
      return await within(listing, msOf(context) - REPLY_MARGIN_MS) ?? []
    },
    feedCreate: async (_context, label) => {
      if (typeof label !== 'string' || !FEED_LABEL.test(label)) return refused()
      return unavailable(FEEDS_NOT_HERE)
    },
    feedUpdate: async (_context, label, reference) => {
      if (typeof label !== 'string' || !FEED_LABEL.test(label) || typeof reference !== 'string' || !FEED_REFERENCE.test(reference)) return refused()
      return unavailable(FEEDS_NOT_HERE)
    }
  }
}
