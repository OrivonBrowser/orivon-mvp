// The web hosts the browser's own name resolver rows list as theirs, by row id: the same `gateways` an installed resolver declares, in force
// while the row is on and with no grant to ask, since the browser ships the row. Data, never code: the rule that reads it
// (../gateways-in-force.ts) branches on no namespace and no row id, and a row that moves into a package declares its own and leaves this list.
import type { NameGateway } from '../../../contracts/index.js'
import { ENS_RESOLVER_ID } from '../../../integrations/registry-model.js'

export const BUILTIN_GATEWAYS: Readonly<Record<string, readonly NameGateway[]>> = {
  [ENS_RESOLVER_ID]: [{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }]
}
