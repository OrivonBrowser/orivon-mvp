// Hands the verifier host the Swarm chunk rows that Delete, and the removal of a profile's separate storage, queued for deletion
// (`CodePartitions.chunksToForget`). The host cannot be asked while it sleeps, and it is not woken for this: the keys stay queued on
// disk and go at the host's next start, or at the next retirement while it runs. No Electron: the host's state comes in.

import { MAX_FORGET_SITES } from '../../protocols/verifier-host/protocol.js'
import type { CodePartitions } from './code-partitions.js'

/** The longest the host is given to delete one batch; it only ever deletes rows. */
const SEND_DEADLINE_MS = 30_000

export interface ChunkDeliveryDeps {
  readonly partitions: () => CodePartitions
  /** Whether the host listens now. */
  readonly listening: () => boolean
  /** Asks the host to delete the rows under `sites` (`MAX_FORGET_SITES` at most); rejects when it cannot. */
  readonly send: (sites: readonly string[], deadlineMs: number) => Promise<unknown>
  readonly log: (line: string) => void
}

/**
 * Sends what is queued, a batch at a time, when the host listens; a batch leaves the queue only once the host has answered it. Calls
 * run one after another, and none rejects: a failure is logged, and the keys stay queued for the next call.
 */
export function createChunkDelivery (deps: ChunkDeliveryDeps): () => Promise<void> {
  let last: Promise<void> = Promise.resolve()
  const run = async (): Promise<void> => {
    try {
      if (!deps.listening()) return
      const partitions = deps.partitions()
      for (let batch = partitions.chunksToForget().slice(0, MAX_FORGET_SITES); batch.length > 0; batch = partitions.chunksToForget().slice(0, MAX_FORGET_SITES)) {
        await deps.send(batch, SEND_DEADLINE_MS)
        partitions.chunksForgotten(batch)
      }
    } catch (error) {
      deps.log(`swarm: the host could not delete the chunks kept for a deleted site, and will be asked again at its next start (${error instanceof Error ? error.message : String(error)})`)
    }
  }
  return async () => {
    last = last.then(run)
    await last
  }
}
