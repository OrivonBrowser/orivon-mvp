// Which gateways a name resolver declared are in force now, and the table that holds them (src/main/name-gateways/gateway-table.ts), fed at
// start and at every change of the rows or of what the person accepted, as the address schemes protocols claim are
// (src/main/verifier/scheme-claims.ts). A gateway is in force while its resolver's row for its namespace is on and not revoked, and
//   - an installed resolver's record holds the grant `name-gateways` on for the very declaration the row holds (the person accepted its hosts), or
//   - the row is one the browser ships and lists the gateway itself (./builtins/gateways.ts), which has no grant to ask.
// Plain TypeScript over the stores: it branches on no namespace and no row id.
import type { NameGateway } from '../../contracts/index.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { GatewayTable } from '../name-gateways/gateway-table.js'
import { BUILTIN_GATEWAYS } from './builtins/gateways.js'
import { gatewaysOf } from './gateway-claims.js'
import { GATEWAYS_GRANT_ID } from './gateway-words.js'
import type { RevocationOf } from './registry-store.js'

/** What the gateways in force are read from. */
export interface GatewaySource {
  readonly entries: () => readonly IntegrationEntry[]
  readonly revocationOf: RevocationOf
  readonly onChange: (listener: () => void) => () => void
  readonly grants: {
    readonly get: (principal: Principal) => IntegrationGrant | undefined
    readonly onChange: (listener: (principal: Principal) => void) => () => void
  }
}

/** Whether the person accepted the gateways of the declaration `entry` holds: the record holds the grant on, for this declaration, and the integration is not waiting for its publisher. */
function holdsGrant (entry: IntegrationEntry, source: Pick<GatewaySource, 'grants'>): boolean {
  if (entry.principal === undefined) return false
  const record = source.grants.get(entry.principal)
  return record !== undefined && record.stopped === undefined && record.declarationHash === entry.declarationHash && record.grants.some((item) => item.id === GATEWAYS_GRANT_ID && item.on)
}

/** The gateways of the row `entry`, or none while it declares none or the person has not accepted them. */
function gatewaysOfRow (entry: IntegrationEntry, source: Pick<GatewaySource, 'grants'>, builtin: Readonly<Record<string, readonly NameGateway[]>>): readonly NameGateway[] {
  if (entry.builtIn) return builtin[entry.id] ?? []
  if (entry.declaration === undefined || !holdsGrant(entry, source)) return []
  return gatewaysOf(entry.declaration)
}

/**
 * The gateways in force: those of each row serving a namespace that is on, not revoked and not the engine's, a namespace's rows in the person's order and
 * each row's in the order it lists them, so the first of a namespace is the one a link to its names uses.
 */
export function gatewaysInForce (source: GatewaySource, builtin: Readonly<Record<string, readonly NameGateway[]>> = BUILTIN_GATEWAYS): readonly NameGateway[] {
  const rows = source.entries().filter((entry) => entry.type === 'name-resolution' && entry.state === 'on' && entry.engine !== true && source.revocationOf(entry) === undefined)
  return [...new Set(rows.map((entry) => entry.key))].flatMap((key) => rows
    .filter((entry) => entry.key === key)
    .sort((a, b) => a.order - b.order)
    .flatMap((entry) => gatewaysOfRow(entry, source, builtin).filter((gateway) => gateway.namespace === key)))
}

/** Feeds `table` now and at every change of the rows or of a record. Returns how to stop. */
export function followGateways (source: GatewaySource, table: Pick<GatewayTable, 'set'>, builtin: Readonly<Record<string, readonly NameGateway[]>> = BUILTIN_GATEWAYS): () => void {
  const feed = (): void => { table.set(gatewaysInForce(source, builtin)) }
  feed()
  const stops = [source.onChange(feed), source.grants.onChange(feed)]
  return () => { for (const stop of stops) stop() }
}
