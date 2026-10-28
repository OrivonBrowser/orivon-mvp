// The part of the integrations domain's dependencies that comes from the running browser: what an integration's own page
// reads, and the nodes it can restart. Absent while the standards have not started, and the page then has no detail to show.
import { IPFS_NODE_ID, SWARM_NODE_ID } from './builtins/network-nodes.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { SubsystemContext } from '../registry.js'
import { ipfsNode } from '../verifier/ipfs-node-subsystem.js'
import { swarmNode } from '../verifier/swarm-node-subsystem.js'
import { detailFactsOf } from './detail-facts.js'
import type { IntegrationsDomainDeps } from './integrations-domain.js'
import { defaultHealth } from './page-rows.js'

/** The service as the build that adds the kill switch gives it: without that, no row was turned off by Orivon. */
interface MayRevoke {
  readonly revocationOf?: (entry: IntegrationEntry) => string | undefined
}

export function detailDeps (ctx: SubsystemContext): Pick<IntegrationsDomainDeps, 'detail'> {
  const standards = ctx.standards
  const service = ctx.integrations as MayRevoke | undefined
  if (standards === undefined) return {}
  return {
    detail: detailFactsOf({
      standards,
      healthOf: ctx.integrationHealth?.healthOf ?? defaultHealth,
      broker: ctx.broker,
      // Published after the pages start, so it is read at each ask.
      softeningFor: async (origin, badge) => ctx.scoreSofteningFor === undefined ? { level: undefined, badge: undefined } : await ctx.scoreSofteningFor(origin, badge),
      revocationOf: service?.revocationOf?.bind(service),
      restarts: new Map([
        [IPFS_NODE_ID, async () => { await ipfsNode.restart() }],
        [SWARM_NODE_ID, async () => { await swarmNode.restart() }]
      ])
    })
  }
}
