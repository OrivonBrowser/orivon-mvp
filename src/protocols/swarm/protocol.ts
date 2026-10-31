import { defineProtocol } from '../protocol.js'
import type { LoadSource, Protocol } from '../protocol.js'
import { createSwarmAddressResolvers } from './address-resolver.js'
import { SWARM } from './descriptor.js'
import { createSwarmGatherer } from './gatherer.js'
import type { SwarmGathererOptions } from './gatherer.js'
import type { DataGatherer } from '../resolution/providers.js'

/** Swarm as a protocol: `bzz://` addresses, and the row `swarm-node` that loads any record naming Swarm content, `.eth` names' included. */
export function swarmProtocol (options: SwarmGathererOptions, installed: readonly LoadSource[] = []): Protocol {
  return swarmProtocolOf(createSwarmGatherer(options), installed)
}

/** The same protocol over a gatherer chosen by the caller, and `installed`, the rows installed integrations brought (`verifier-host/endpoint-sources.ts`). */
export function swarmProtocolOf (gatherer: DataGatherer, installed: readonly LoadSource[] = []): Protocol {
  return defineProtocol(SWARM, { resolvers: createSwarmAddressResolvers(), sources: [{ row: 'swarm-node', gatherer }, ...installed] })
}
