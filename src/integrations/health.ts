// What an integration reports about itself, and what a page shows for it. The router skips a failing row, the
// Health view lists a row that needs setup, and the dashboard raises an alert for either.

import type { StandardCode } from '../contracts/index.js'

export const HEALTH_STATUSES = ['working', 'starting', 'needs-setup', 'needs-ok', 'failing', 'off'] as const
export type HealthStatus = typeof HEALTH_STATUSES[number]

export type IntegrationHealth =
  | { readonly status: 'working' }
  | { readonly status: 'starting' }
  /** It cannot answer until the person does something: a code with no provider, a node still syncing. `startFailed` is set when the reason is Orivon's own, not the person's: it could not start the integration. `heldOff` is set on a row that stands Off for another row's sake, which the person did not choose: the reason says where to turn that row on. */
  | { readonly status: 'needs-setup', readonly reason: string, readonly code?: StandardCode, readonly startFailed?: true, readonly heldOff?: true }
  /** It is stopped until the person says yes to something it asks: the publisher of its site changed. */
  | { readonly status: 'needs-ok', readonly reason: string }
  /** It answered wrongly or not at all `strikes` times since `since` (milliseconds since the epoch). */
  | { readonly status: 'failing', readonly reason: string, readonly since: number, readonly strikes: number }
  | { readonly status: 'off', readonly reason?: string }
