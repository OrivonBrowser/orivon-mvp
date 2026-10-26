import { defineProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'
import { createSwarmAddressResolvers } from './address-resolver.js'
import { SWARM } from './descriptor.js'
import { createSwarmGatherer } from './gatherer.js'
import type { SwarmGathererOptions } from './gatherer.js'
import type { DataGatherer } from '../resolution/providers.js'

/** Swarm as a protocol: `bzz://` addresses, and the row `swarm-node` that loads any record naming Swarm content, `.eth` names' included. */
export function swarmProtocol (options: SwarmGathererOptions): Protocol {
  return swarmProtocolOf(createSwarmGatherer(options))
}

/** The same protocol over a gatherer chosen by the caller. */
export function swarmProtocolOf (gatherer: DataGatherer): Protocol {
  return defineProtocol(SWARM, { resolvers: createSwarmAddressResolvers(), sources: [{ row: 'swarm-node', gatherer }] })
}
