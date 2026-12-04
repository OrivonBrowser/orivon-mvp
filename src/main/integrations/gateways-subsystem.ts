// Gives the table of gateways in force (src/main/name-gateways/gateway-table.ts) its first list, from the registry of integrations, before any
// window opens, so a restored tab's saved addresses map as the live ones do, and keeps it level from then on. Must be listed after
// integrationsSubsystem. A registry that cannot be read leaves the table empty: no address is mapped.
import { GATEWAY_TABLE } from '../name-gateways/gateway-table.js'
import type { Subsystem } from '../registry.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { followGateways } from './gateways-in-force.js'

export const gatewaysSubsystem: Subsystem = {
  name: 'name-gateways',
  afterReady: (ctx) => {
    try {
      if (ctx.integrations === undefined) throw new Error('the registry of integrations did not start')
      followGateways(ctx.integrations, GATEWAY_TABLE)
    } catch (error) {
      console.error('[name-gateways] the registry of integrations could not be read, so no gateway address opens as a name:', error)
      noteProblem({ area: 'names', code: 'gateways-unread', summary: 'Orivon could not read which gateway addresses the integrations list, so it opens none of them as a name.' })
    }
  }
}
