// The publish group of `SWARM_0_4` as the node's page answers it: the folder arrives in pieces (`uploadBegin`, `uploadChunk`), is held in memory for the space of the site that sent it,
// and goes to Swarm as one collection (`upload`), which a site rejoins with `uploadStatus`. The person said yes at the browser's gate before `upload` ran. Feeds are not answered here yet.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { batchView } from '../../../protocols/swarm-node/upload-plan.js'
import { NOT_LISTED } from '../publisher/page-words.js'
import { REPLY_MARGIN_MS } from '../publisher/ports.js'
import type { Staging } from '../publisher/staged.js'
import type { NodeApi } from '../publisher/node-api.js'
import type { StagedUpload } from '../publisher/staged-upload.js'
import { refused, unavailable } from '../publisher/words.js'

export const FEEDS_NOT_HERE = 'Feeds are not answered on this code yet: use SWARM_0_3 for them.'
/** What a call that declares no deadline is given to wait for an upload to end. */
const DEFAULT_CALL_MS = 60_000
const MAX_LISTED = 16

export interface PublishingDeps {
  readonly staging: Staging
  readonly flow: StagedUpload
  readonly node: NodeApi
  /** Starts the node unless it runs; rejects with why it cannot. */
  readonly ensure: () => Promise<unknown>
  readonly touch: () => void
  readonly now: () => number
}

type Call<A extends readonly unknown[], R> = (context: IntegrationCallContext, ...args: A) => Promise<R>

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
    batches: async (context) => {
      await deps.ensure().catch((): never => unavailable(NOT_LISTED))
      deps.touch()
      const listed = await deps.node.stamps(context.signal)
      if (!listed.ok) return unavailable(NOT_LISTED)
      return listed.stamps.map(batchView).filter((view) => view.state !== 'none').slice(0, MAX_LISTED)
        .map((view) => ({ state: view.state, holds: view.capacityBytes, used: view.usedBytes, secondsLeft: view.secondsLeft }))
    },
    feedCreate: async () => unavailable(FEEDS_NOT_HERE),
    feedUpdate: async () => unavailable(FEEDS_NOT_HERE)
  }
}
