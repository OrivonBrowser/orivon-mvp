// What an installed or shipped integration may reach with the browser's sockets now. Its type must reach the network (a Network node, Data gathering,
// a Protocol or a Tunnel: `REACH_CLASS_BY_TYPE`), a row of it must be switched on, and the person's record must hold what carries the reach: for a Network
// node, Data gathering and a Tunnel the grant of the type, which reaches whatever the egress rule allows; for a Protocol the grants of the servers its
// declaration names (`net`) that are on, which reach those servers and nothing else. A row that ships with the browser is read exactly as an installed one,
// from the same record. Read on every call by the broker's net path (`IntegrationEgress`) and when a host is started, never kept. Plain TypeScript over the stores.
import type { Principal } from '../../broker/policy/principal.js'
import { serverOfNetGrant } from '../../standards/net-need.js'
import type { IntegrationsService } from './integrations-service.js'
import { REACH_CLASS_BY_TYPE } from './reach-tables.js'

/** How far an integration's sockets reach. */
export interface EgressReach {
  /** The `https` servers (`host:port`) a protocol's sockets reach, and nothing else. Absent: whatever the egress rule allows. */
  readonly servers?: readonly string[]
}

type Held = Pick<IntegrationsService, 'entries' | 'grants'>

/** The reach `principal` holds now, or undefined when it holds none. */
export function egressReach (integrations: Held, principal: Principal): EgressReach | undefined {
  const row = integrations.entries().find((entry) => entry.principal === principal && entry.state !== 'off')
  const type = row?.type
  if (row === undefined || type === undefined || REACH_CLASS_BY_TYPE[type] !== 'egress') return undefined
  const record = integrations.grants.get(principal)
  if (record === undefined || record.type !== type) return undefined
  if (type !== 'protocol') return record.grants.some((item) => item.id === type && item.on) ? {} : undefined
  if (!record.grants.some((item) => item.id === type && item.on)) return undefined
  const declared = row.declaration?.type === 'protocol' ? row.declaration.net ?? [] : []
  const servers = declared.map((need) => need.server).filter((server) => record.grants.some((item) => item.on && serverOfNetGrant(item.id) === server))
  return servers.length === 0 ? undefined : { servers }
}

/** Whether the integration may use the browser's sockets at all now. */
export function holdsEgress (integrations: Held, principal: Principal): boolean {
  return egressReach(integrations, principal) !== undefined
}

/** One word for the reach held, equal for equal reaches whatever order the switches were turned in: a change of it ends the sockets opened under the old one. */
export function egressReachKey (integrations: Held, principal: Principal): string {
  const reach = egressReach(integrations, principal)
  if (reach === undefined) return 'none'
  return reach.servers === undefined ? 'type' : `servers:${[...reach.servers].sort().join(',')}`
}

/** What a host is started with: whether it is given `window.orivonIntegration.net`, and the key of the reach that gave it, kept to tell later whether the reach moved. */
export function hostEgress (integrations: Held, principal: Principal): { readonly egress: boolean, readonly reach: string } {
  const reach = egressReachKey(integrations, principal)
  return { egress: reach !== 'none', reach }
}

/**
 * Whether a host started under reach `atFork` must end now that the record holds `now`: the page's `net` is fixed when its host starts, so a host that
 * gained the network, changed the servers it reaches or lost them starts again with what is held. Losing the whole of the egress rule only ends the sockets.
 */
export function reachEndsHost (atFork: string, now: string): boolean {
  return atFork !== now && !(atFork === 'type' && now === 'none')
}
