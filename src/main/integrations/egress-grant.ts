// Whether an installed integration may use the browser's sockets now: its type reaches the network (a Network node, Data gathering,
// a Protocol or a Tunnel: `REACH_CLASS_BY_TYPE`), a row of it is switched on, and the person's record holds the grant of that type. Read on every
// call by the broker's net path (`IntegrationEgress.holds`) and when a host is started, never kept. Plain TypeScript over the stores.
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationsService } from './integrations-service.js'
import { REACH_CLASS_BY_TYPE } from './reach-tables.js'

export function holdsEgress (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal): boolean {
  const type = integrations.entries().find((entry) => !entry.builtIn && entry.principal === principal && entry.state !== 'off')?.type
  if (type === undefined || REACH_CLASS_BY_TYPE[type] !== 'egress') return false
  const record = integrations.grants.get(principal)
  return record !== undefined && record.type === type && record.grants.some((item) => item.id === type && item.on)
}
