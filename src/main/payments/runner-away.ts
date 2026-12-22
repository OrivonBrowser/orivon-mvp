// The payments that wait for an integration that is off or gone. Nothing of them is ended: the runner looks again at every poll and
// goes on by itself once the integration's page can be asked, and the panel meanwhile says what to turn on or add back.
import type { AwayIntegration, RunnerDeps } from './runner-types.js'

export interface AwayWaits {
  /** The integration each waiting payment needs, by payment id. */
  readonly sites: ReadonlyMap<string, AwayIntegration>
  /** Whether the facilitator's integration is away; the payment is noted as waiting for it, or no longer. */
  waits: (paymentId: string, facilitatorId: string) => boolean
  forget: (paymentId: string) => void
}

export function createAwayWaits (awayOf: RunnerDeps['awayOf'], log: (message: string) => void, changed: () => void): AwayWaits {
  const sites = new Map<string, AwayIntegration>()
  const forget = (id: string): void => { if (sites.delete(id)) changed() }
  return {
    sites,
    forget,
    waits (id, facilitatorId) {
      const away = awayOf?.(facilitatorId)
      if (away === undefined) { forget(id); return false }
      const before = sites.get(id)
      if (before?.site !== away.site || before.off !== away.off) {
        sites.set(id, away)
        log(`[payments] payment ${id} waits: the integration of one of its steps is ${away.off ? 'turned off' : 'not installed'}`)
        changed()
      }
      return true
    }
  }
}
