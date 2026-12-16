// A real IPFS or Swarm gatherer as the registry's walk sees the reader that wraps it: the mount tells the walk the CID every block was hashed against as the identity `cid:<cid>`, as
// the reader of the package does, and nothing of the gatherer's own root crosses to the walk. The row that holds it says it hashes the content (`asHashingIpfsRow`).
import type { DataGatherer } from '../resolution/providers.js'
import type { IpfsGatherer } from '../../packages/ipfs/library/gatherer.js'
import type { SwarmGatherer } from '../../packages/swarm/library/gatherer.js'

export function asReader (gatherer: IpfsGatherer | SwarmGatherer): DataGatherer {
  return {
    id: gatherer.id,
    ...(gatherer.checksDdoc === undefined ? {} : { checksDdoc: gatherer.checksDdoc }),
    supports: (records) => gatherer.supports(records),
    mount: async (name, records, signal, partition, hints) => {
      const site = await gatherer.mount(name, records, signal, partition, hints)
      return { ...site, root: { identity: `cid:${site.root.cid}` } }
    }
  }
}
