// The publish group as the node's page answers it, for every code that has one: the folder arrives in pieces (`uploadBegin`, `uploadChunk`), is held in memory for the space of the site that sent it,
// and goes to Swarm as one collection (`upload`), which a site rejoins with `uploadStatus`. The person said yes at the browser's gate before `upload`, `feedCreate` or `feedUpdate` ran. A feed belongs to the site id
// the call carries: its record is kept by the page (`../publisher/feed-keys.ts`) under that id, so a Clear of the site's data keeps it and a Delete of the site ends it (`host.ts`). A call that
// carries no id serves no site and owns no feed.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { batchView } from '../node-protocol/upload-plan.js'
import { FEED_LABEL, FEED_REFERENCE } from '../publisher/feed-arguments.js'
import type { FeedFlow } from '../publisher/feed-flow.js'
import { REPLY_MARGIN_MS } from '../publisher/ports.js'
import type { PublishCall } from '../publisher/ports.js'
import type { Staging } from '../publisher/staged.js'
import type { NodeApi } from '../publisher/node-api.js'
import type { StagedUpload, StagedUploadDeps } from '../publisher/staged-upload.js'
import { refused, unavailable } from '../publisher/words.js'

/** What a feed call of a call that serves no site is told: a feed is a site's. */
export const NO_SITE_WORDS = 'This call serves no site, and only a site has a feed.'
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
  /** The feeds: what makes, updates and lists them for a caller, here the id of the site the call serves. */
  readonly feeds: FeedFlow
  /** Resolves once what the feeds are kept in can be read: the vault has loaded and an earlier version's feeds were carried in; rejects with the words to say when they cannot be. */
  readonly settled: () => Promise<void>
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

export interface Publishing {
  readonly uploadBegin: Call<[unknown, unknown], { accepted: boolean }>
  readonly uploadChunk: Call<[unknown, unknown], { received: number }>
  readonly upload: Call<[unknown], unknown>
  readonly uploadStatus: Call<[unknown], unknown>
  readonly batches: Call<[], unknown[]>
  readonly feedCreate: Call<[unknown], Awaited<ReturnType<FeedFlow['create']>>>
  readonly feedUpdate: Call<[unknown, unknown], Awaited<ReturnType<FeedFlow['update']>>>
}

const spaceOf = (context: IntegrationCallContext): string => context.partition ?? ''

export function createPublishing (deps: PublishingDeps): Publishing {
  const msOf = (context: IntegrationCallContext): number => Number.isFinite(context.deadlineAt) ? Math.max(0, context.deadlineAt - deps.now()) : DEFAULT_CALL_MS + REPLY_MARGIN_MS
  /** The call a feed is made, updated or listed in: the caller is the id of the site it serves, which no other site is handed, so no site reaches another's feed. */
  const siteCall = (context: IntegrationCallContext): PublishCall => {
    if (context.siteId === undefined) return unavailable(NO_SITE_WORDS)
    return { caller: context.siteId, origin: undefined, sender: undefined, ms: msOf(context), signal: context.signal }
  }
  /**
   * A feed call with a wrong argument is refused as `invalid` first, whoever asks and whatever the page has loaded: the standard's vectors expect it of a caller that serves no site, as the install's own
   * test is, and before the feeds can be read. One that serves a site still goes through the flow, which refuses it before it reads anything and counts it. A right one waits for the feeds, then goes on.
   */
  const feedCall = async <T>(context: IntegrationCallContext, shaped: boolean, run: (call: PublishCall) => Promise<T>): Promise<T> => {
    if (!shaped) return context.siteId === undefined ? refused() : await run(siteCall(context))
    const call = siteCall(context)
    await deps.settled()
    return await run(call)
  }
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
    // A label or a reference that is no text is refused before anything is read or made: the flow checks its shape, not its type.
    feedCreate: async (context, label) => {
      if (typeof label !== 'string') return refused()
      return await feedCall(context, FEED_LABEL.test(label), async (call) => await deps.feeds.create(call, label))
    },
    feedUpdate: async (context, label, reference) => {
      if (typeof label !== 'string' || typeof reference !== 'string') return refused()
      return await feedCall(context, FEED_LABEL.test(label) && FEED_REFERENCE.test(reference), async (call) => await deps.feeds.update(call, label, reference))
    }
  }
}
