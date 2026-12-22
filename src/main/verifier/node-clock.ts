// The lead the local nodes' wall clocks carry: how far this computer's clock is behind the true time, in ms, negative
// when ahead. Only a measurement three operators agree on moves it, because a node's own TLS judges certificate dates
// by this clock; the node controllers hand it to their processes. No `electron` import.

import type { LightClientState } from '../../protocols/verifier-host/protocol.js'

let lead = 0
const listeners = new Set<() => void>()
/** The lead the light client last synced with, when it rests on three operators; 0 for none; undefined before a sync. */
let syncedLead: number | undefined

/**
 * Sets the lead from what the light client says, and from `checkpointLead`, the checkpoint fetch's three-operator lead,
 * until it has synced. A lead two servers gave alone stays out of it.
 */
export function lendNodeClock (client: LightClientState, checkpointLead: number): void {
  // A client that is catching up again, or failed, keeps what it last said: the node's clock does not flicker with it.
  if (client.state === 'synced') syncedLead = client.clockLeadBroad === true ? client.clockLeadMs ?? 0 : 0
  else if (client.state === 'off') syncedLead = undefined
  setNodeClockLead(syncedLead ?? checkpointLead)
}

export function nodeClockLead (): number {
  return lead
}

function setNodeClockLead (ms: number): void {
  if (ms === lead) return
  lead = ms
  for (const listener of [...listeners]) listener()
}

/** Called when the lead changes; returns the unsubscribe. */
export function onNodeClockLead (listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
