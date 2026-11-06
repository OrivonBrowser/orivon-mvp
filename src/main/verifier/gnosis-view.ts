// What Settings and the main process's log say about Gnosis Chain's light client, in words. It runs only while something reads the chain (a page, or the
// Swarm node), so its states are told from the shared client's: `off` is the ordinary one. Read-only. A reason arrives with every address already masked.

import { GNOSIS_IDLE_MS } from '../../protocols/verifier-host/protocol.js'
import type { LightClientState } from '../../protocols/verifier-host/protocol.js'
import type { EthServers } from './eth-servers.js'
import { ago, STALE_HEAD_MS } from './status-view.js'
import type { LightClientLogLine } from './status-view.js'

export interface GnosisClientView {
  /** One word for the badge: off, starting, syncing, synced or failed. */
  readonly state: LightClientState['state']
  /** The sentence under it. */
  readonly summary: string
}

const OWN_FAILED = " Orivon's servers are not asked instead, so Gnosis Chain cannot be read. Check the servers you set in Settings > Web3, or choose Orivon's servers there."

function serversWords (own: EthServers['own']): string {
  if (own.execution) return own.consensus ? 'your own servers' : 'your own Gnosis servers'
  return own.consensus ? 'your own Gnosis beacon server' : "Orivon's servers"
}

const IDLE_WORDS = `${String(Math.round(GNOSIS_IDLE_MS / 60_000))} minutes`

export function gnosisClientView (status: LightClientState, now: number, own: EthServers['own']): GnosisClientView {
  const through = serversWords(own)
  switch (status.state) {
    case 'off': return { state: 'off', summary: `Off. It starts when a page or the Swarm node reads Gnosis Chain, and stops again after ${IDLE_WORDS} without a read.` }
    case 'starting': return { state: 'starting', summary: 'Starting.' }
    case 'syncing': return { state: 'syncing', summary: `Catching up with Gnosis Chain through ${through}, since ${ago(now - status.since)}.` }
    case 'synced': {
      const headAge = now + (status.clockLeadMs ?? 0) - status.at
      return headAge > STALE_HEAD_MS
        ? { state: 'syncing', summary: `Behind Gnosis Chain through ${through}: the newest block it has verified, ${status.block.toLocaleString('en-US')}, was produced ${ago(headAge)}.` }
        : { state: 'synced', summary: `Following Gnosis Chain through ${through}: block ${status.block.toLocaleString('en-US')}, produced ${ago(headAge)}. It stops after ${IDLE_WORDS} without a read.` }
    }
    case 'failed': return { state: 'failed', summary: `Failed: ${status.reason}.${status.retryAt === undefined ? '' : ` Trying again ${status.retryAt <= now ? 'now' : `in ${String(Math.ceil((status.retryAt - now) / 1000))} s`}.`}${(own.execution || own.consensus) && status.ownServersFailed === true ? OWN_FAILED : ''}` }
  }
}

/**
 * The log lines for the client's status, with the words a report holds: a failure once until its reason changes, a sync once until the next failure, and
 * the stop once. The lines name no address and no checkpoint.
 */
export function gnosisClientLog (): (status: LightClientState) => LightClientLogLine | undefined {
  let failure: string | undefined
  let syncLogged = false
  let running = false
  return (status) => {
    if (status.state === 'failed') {
      running = true
      syncLogged = false
      if (status.reason === failure) return undefined
      failure = status.reason
      return { level: 'error', text: `Gnosis light client failed: ${status.reason}` }
    }
    if (status.state === 'off') {
      if (!running) return undefined
      running = false
      syncLogged = false
      failure = undefined
      return { level: 'log', text: `Gnosis light client stopped: no read of Gnosis Chain for ${IDLE_WORDS}` }
    }
    running = true
    if (status.state !== 'synced' || syncLogged) return undefined
    syncLogged = true
    failure = undefined
    return { level: 'log', text: `Gnosis light client synced at block ${String(status.block)}` }
  }
}
