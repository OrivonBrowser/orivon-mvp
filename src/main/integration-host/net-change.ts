// A host is given `net` or not when it starts, so one whose declaration now says otherwise has to start again. Only the declaration counts: a row switched off
// is the off switch's (the host sleeps, its storage stays), and a row that is gone is the removal's (the host is ended and its storage cleared). No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import { declaredNet } from '../integrations/declared-sockets.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { HostPool } from './host-pool.js'

/** The principals among the live hosts whose declaration no longer says what they were started with. */
export function netChanged (atStart: Iterable<{ readonly principal: Principal, readonly egress: boolean }>, live: ReadonlySet<string>, integrations: Pick<IntegrationsService, 'entries'>): Set<Principal> {
  const changed = new Set<Principal>()
  for (const { principal, egress } of atStart) {
    const now = declaredNet(integrations, principal)
    if (live.has(principal) && now !== undefined && now !== egress) changed.add(principal)
  }
  return changed
}

/** Puts the host to sleep, keeping what it stored, then starts it again if it runs in the background; any other starts at its next call. */
export async function startWithNewNet (pool: Pick<HostPool, 'sleepAtOnce'>, principal: Principal, applyBackground: (principal: Principal) => Promise<void>): Promise<void> {
  await pool.sleepAtOnce(principal)
  await applyBackground(principal)
}
