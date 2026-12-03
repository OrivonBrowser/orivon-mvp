// Test builds only: how long an on-demand integration host may go unused before it sleeps, and what the lifetime manager says of
// each host, so an end-to-end run need not wait ten minutes or guess. Gated on the compiled-in flag of the developer grant, so an
// ordinary build carries none of it: scripts/guards/dev-grant-absent.mjs looks for ORIVON_TEST_INTEGRATION_IDLE_MS in the output.
import type { Principal } from '../../broker/policy/principal.js'
import type { LifetimeState } from '../../integrations/lifetime.js'
import type { StrikeKind } from '../../integrations/strikes.js'
import type { IntegrationLifetime } from '../integration-host/lifetime-manager.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** Below this a timer would fire before a spec could look: the ordinary idle time is kept instead. */
const MIN_IDLE_MS = 100

/** The idle time a suite asked for, or undefined for the ordinary one. */
export function parseIdleMs (env: Readonly<Record<string, string | undefined>>): number | undefined {
  const idle = Number(env['ORIVON_TEST_INTEGRATION_IDLE_MS'])
  return Number.isFinite(idle) && idle >= MIN_IDLE_MS ? idle : undefined
}

/** Test builds only: how long an on-demand host goes unused before it sleeps; undefined in an ordinary build. */
export function testIdleMs (): number | undefined {
  return SEAM_ENABLED ? parseIdleMs(process.env) : undefined
}

/** One integration's life as the lifetime manager holds it. */
export interface LifetimeFacts {
  readonly principal: Principal
  readonly state: LifetimeState
  /** The strikes inside the window and what kind they were, when the integration is failing. */
  readonly failing?: { readonly strikes: number, readonly kind: string }
  /** Whether the router leaves it out of its order now. */
  readonly skipped: boolean
}

export interface LifetimeSeam {
  /** The life of every integration the manager knows. */
  lifetime: () => readonly LifetimeFacts[]
  /** Counts a strike against an integration, as a channel that saw a bad reply does. */
  strike: (principal: Principal, kind: StrikeKind) => void
}

/** What the seam reads and does of the lifetime manager; the part `installIntegrationHostSeam` spreads into the global. */
export function createLifetimeSeam (lifetime: IntegrationLifetime): LifetimeSeam {
  return {
    lifetime: () => [...lifetime.states()].map(([principal, state]) => {
      const failing = lifetime.failing(principal)
      return { principal, state, skipped: lifetime.skipped(principal), ...(failing === undefined ? {} : { failing: { strikes: failing.strikes, kind: failing.kind } }) }
    }),
    strike: (principal, kind) => { lifetime.strike(principal, kind, 'a strike from a test') }
  }
}
