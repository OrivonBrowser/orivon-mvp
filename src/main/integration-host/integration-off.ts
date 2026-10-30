// What an integration switched off, by the person or by Orivon's list, does to its host: the host leaves and the integration's
// storage stays. No Electron: the pool and the rows come in, so the rule runs under plain vitest.
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { HostPool } from './host-pool.js'

/** Whether one of the integration's installed rows is on (On or Ask). With every row off its host does not run and none of its code calls is answered. */
export function integrationIsOn (rows: ReadonlyArray<Pick<IntegrationEntry, 'builtIn' | 'principal' | 'state'>>, principal: Principal): boolean {
  return rows.some((row) => !row.builtIn && row.principal === principal && row.state !== 'off')
}

export interface OffSwitchDeps {
  readonly pool: Pick<HostPool, 'live' | 'sleep'>
  /** Whether the integration may run now: one of its rows is on, or an install is testing it. */
  readonly isOn: (principal: Principal) => boolean
  /** An integration that was put to sleep for being off is on again: whatever has Background execution starts. Never rejects. */
  readonly resumed: () => void
  readonly log: (message: string) => void
}

export interface OffSwitch {
  /** Reads the rows now: puts the host of every integration that is off to sleep, and tells `resumed` of those that came back on. Call it on every change of the rows or the grants. */
  settle: () => void
  /** The integration is gone, so nothing is resumed for it. */
  forget: (principal: Principal) => void
}

export function createOffSwitch (deps: OffSwitchDeps): OffSwitch {
  /** The integrations whose host was put to sleep for being off and that have not been on since. */
  const sleptOff = new Set<Principal>()
  return {
    settle () {
      for (const principal of deps.pool.live()) {
        if (deps.isOn(principal)) continue
        sleptOff.add(principal)
        // Sleeping keeps what the host's session stored: switching off is not removing.
        deps.pool.sleep(principal).catch((error: unknown) => { deps.log(`[integration-host] ${principal} is off and its host did not leave: ${String(error)}`) })
      }
      let back = false
      for (const principal of [...sleptOff]) {
        if (!deps.isOn(principal)) continue
        sleptOff.delete(principal)
        back = true
      }
      if (back) deps.resumed()
    },
    forget: (principal) => { sleptOff.delete(principal) }
  }
}
