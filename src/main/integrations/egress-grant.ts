// What an installed or shipped integration may reach with the browser's sockets now. Its type must reach the network (a Network node, Data gathering,
// a Protocol or a Tunnel: `REACH_CLASS_BY_TYPE`), a row of it must be switched on, and the person's record must hold what carries the reach: the grant of
// the type, which reaches whatever the egress rule allows, unless the declaration has a `net` (even an empty one), which narrows it to the servers it names
// that are on and nothing else. A row that ships with the browser is read exactly as an installed one, from the same record. Read on every call by the
// broker's net path (`IntegrationEgress`) and when a host is started, never kept.
// Plain TypeScript over the stores.
import type { Principal } from '../../broker/policy/principal.js'
import { declaredNet, serverOfNetGrant } from '../../standards/net-need.js'
import type { IntegrationsService } from './integrations-service.js'
import { declaresSocketKind } from './declared-sockets.js'
import { REACH_CLASS_BY_TYPE } from './reach-tables.js'

/** How far an integration's sockets reach. */
export interface EgressReach {
  /** The `https` servers (`host:port`) an integration that declared `net` reaches, and nothing else. Absent: whatever the egress rule allows. */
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
  if (!record.grants.some((item) => item.id === type && item.on)) return undefined
  // A declaration that cannot be read says nothing about its servers, so it holds none.
  if (row.declaration === undefined) return undefined
  const declared = declaredNet(row.declaration)
  if (declared === undefined) return {}
  const servers = declared.map((need) => need.server).filter((server) => record.grants.some((item) => item.on && serverOfNetGrant(item.id) === server))
  return servers.length === 0 ? undefined : { servers }
}

/** Whether the integration may use the browser's sockets at all now. */
export function holdsEgress (integrations: Held, principal: Principal): boolean {
  return egressReach(integrations, principal) !== undefined
}

const keyOf = (reach: EgressReach | undefined): string => reach === undefined ? 'none' : reach.servers === undefined ? 'type' : `servers:${[...reach.servers].sort().join(',')}`

/** One word for the reach held, equal for equal reaches whatever order the switches were turned in: a change of it ends the sockets opened under the old one. */
export function egressReachKey (integrations: Held, principal: Principal): string {
  return keyOf(egressReach(integrations, principal))
}

/** Whether a row of the integration that is not off declares a capability a socket serves: what lets its host be given `net` without the grant of its type. */
function declaresSockets (integrations: Held, principal: Principal): boolean {
  const row = integrations.entries().find((entry) => entry.principal === principal && entry.state !== 'off')
  return row?.declaration !== undefined && declaresSocketKind(row.declaration)
}

/**
 * What a host is started with: whether it is given `window.orivonIntegration.net`, the key of the reach that gave it, kept to tell later whether the reach
 * moved, and the servers it holds when its declaration lists them, which the host reads as `net.servers`. All three come from one reading of the record,
 * so the list a host is told and the key that ends it when it moves are the same fact. A declaration that asks for a socket capability is given `net`
 * as well, whatever its type: each socket is still the broker's to allow by what the person granted.
 */
export function hostEgress (integrations: Held, principal: Principal): { readonly egress: boolean, readonly reach: string, readonly servers?: readonly string[] } {
  const held = egressReach(integrations, principal)
  return { egress: held !== undefined || declaresSockets(integrations, principal), reach: keyOf(held), ...(held?.servers === undefined ? {} : { servers: held.servers }) }
}

/**
 * Whether a host started under reach `atFork` must end now that the record holds `now`: the page's `net` is fixed when its host starts, so a host that
 * gained the network, changed the servers it reaches or lost them starts again with what is held. Losing the whole of the egress rule only ends the sockets.
 */
export function reachEndsHost (atFork: string, now: string): boolean {
  return atFork !== now && !(atFork === 'type' && now === 'none')
}
