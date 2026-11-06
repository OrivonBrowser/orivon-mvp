// What an integration switched off, by the person or by Orivon's list, does to its host: the host leaves and the integration's
// storage stays. No Electron: the pool and the rows come in, so the rule runs under plain vitest.
import type { Principal } from '../../broker/policy/principal.js'
import { runsHost } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { HostPool } from './host-pool.js'

/**
 * Whether the integration is not switched off: it has no installed row (an on-the-fly integration of its own site), or one of its rows lets it run
 * (`runsHost`). With every row off, or an AI agent that is not the one in use or whose switch is off, its host does not run and none of its code calls is answered.
 */
export function integrationNotOff (rows: ReadonlyArray<Pick<IntegrationEntry, 'builtIn' | 'principal' | 'state' | 'type'>>, principal: Principal, agentsOn: boolean): boolean {
  const own = rows.filter((row) => !row.builtIn && row.principal === principal)
  return own.length === 0 || own.some((row) => runsHost(row, agentsOn))
}

export interface OffSwitchDeps {
  readonly pool: Pick<HostPool, 'live' | 'sleep'>
  /** Every installed integration, whatever its host is doing. */
  readonly installed: () => readonly Principal[]
  /** Whether the integration may run now: it is not switched off, or an install is testing it. */
  readonly isOn: (principal: Principal) => boolean
  /** An integration that was off is on again: whatever it has as Background execution starts. Never rejects. */
  readonly resumed: (principal: Principal) => void
  readonly log: (message: string) => void
}

export interface OffSwitch {
  /** Reads the rows now: puts the host of every integration that is off to sleep, and tells `resumed` of those that came back on. Call it on every change of the rows or the grants. */
  settle: () => void
  /** The integration is gone, so nothing is resumed for it. */
  forget: (principal: Principal) => void
}

export function createOffSwitch (deps: OffSwitchDeps): OffSwitch {
  /** The integrations seen off and not on since, whether or not a host was up: a restart with the row off leaves one here from the start. */
  const off = new Set<Principal>(deps.installed().filter((principal) => !deps.isOn(principal)))
  return {
    settle () {
      const live = new Set(deps.pool.live())
      for (const principal of new Set([...live, ...deps.installed()])) {
        if (deps.isOn(principal)) continue
        off.add(principal)
        if (!live.has(principal)) continue
        // Sleeping keeps what the host's session stored: switching off is not removing.
        deps.pool.sleep(principal).catch((error: unknown) => { deps.log(`[integration-host] ${principal} is off and its host did not leave: ${String(error)}`) })
      }
      for (const principal of [...off]) {
        if (!deps.isOn(principal)) continue
        off.delete(principal)
        deps.resumed(principal)
      }
    },
    forget: (principal) => { off.delete(principal) }
  }
}
