// One integration the browser ships, as the two places that start and seed every shipped integration read it: the host of a session is started from `spec`, and
// what the integration may use is recorded by `seedShippedGrant` (grants.ts) from the declaration. A package lists its integrations by its door; the one list of
// every package is `../integrations/builtins/shipped.ts`, so neither place names a package or a row.
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import type { FunctionsOf } from '../integration-host/installed-host-spec.js'
import type { HostSpec } from '../integration-host/host-pool.js'
import type { ShippedHost } from './host-spec.js'

export interface ShippedIntegration {
  /** The name its log lines carry. */
  readonly name: string
  /** The id of the registry row that describes it. */
  readonly rowId: string
  /** The origin its bundle is served at. */
  readonly origin: string
  /** The declaration the browser ships for it, as its bundle's manifest carries it. */
  readonly declaration: Integration
  /** The principal of the integration: the one the browser's own files hold. */
  readonly principal: Principal
  /** The spec of its host, or null when `principal` is not its principal or the row lets no host run (`shippedHost`). */
  readonly spec: ShippedHost<FunctionsOf>['spec']
}

/** The spec of the host of `principal`, when `principal` is that of one of `list`; null when it is not. The first integration that answers for it wins, and a principal belongs to one. */
export function shippedSpecOf (list: readonly ShippedIntegration[], ...call: Parameters<ShippedIntegration['spec']>): HostSpec | null {
  for (const shipped of list) {
    const spec = shipped.spec(...call)
    if (spec !== null) return spec
  }
  return null
}
