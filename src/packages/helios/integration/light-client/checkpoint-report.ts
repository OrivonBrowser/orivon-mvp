// The checkpoint a synced client tells its host to keep for the next launch: the root it would start from, with the time of the finalized block, told once for each new root.
import type { Helios } from './client-factories.js'
import type { LightClientReport } from './protocol.js'

async function finalizedTimestamp (helios: Helios): Promise<number | undefined> {
  const block = await helios.request({ method: 'eth_getBlockByNumber', params: ['finalized', false] }) as { timestamp?: unknown } | null
  return typeof block?.timestamp === 'string' ? Number(BigInt(block.timestamp)) : undefined
}

/**
 * Never changes state, on success or failure: a checkpoint is a bonus the shell persists for next launch, not something a `.eth` load waits on, so its own failure (a slow or flaky
 * finalized-block read, say) must never be why a mount fails.
 */
export function checkpointReporter (report: (message: LightClientReport) => void): (client: Helios) => Promise<void> {
  let last: string | undefined
  return async (client) => {
    const root = await client.request({ method: 'helios_getCurrentCheckpoint', params: [] })
    const timestamp = await finalizedTimestamp(client)
    if (typeof root === 'string' && timestamp !== undefined && root !== last) {
      last = root
      report({ type: 'checkpoint', root: root.toLowerCase(), timestamp })
    }
  }
}
