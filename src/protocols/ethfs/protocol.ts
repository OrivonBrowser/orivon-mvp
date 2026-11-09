import { defineProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'
import { createEthfsAddressResolvers } from './address-resolver.js'
import { ETHFS } from './descriptor.js'
import { createEthfsGatherer } from './gatherer.js'
import type { EthfsGathererOptions } from './gatherer.js'

/** EthFS as a protocol: `eth://` addresses, and the row `ethfs` that loads any record naming an EthFS file, `.eth` names' included. */
export function ethfsProtocol (options: EthfsGathererOptions): Protocol {
  return defineProtocol(ETHFS, { resolvers: createEthfsAddressResolvers(), sources: [{ row: 'ethfs', gatherer: createEthfsGatherer(options) }] })
}
