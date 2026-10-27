import type { ContentAddress } from '../../broker/policy/pin.js'
import { HELIOS } from '../../protocols/resolution/records.js'
import { pointerChainVerdict } from '../../protocols/resolution/pointer-chain.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/** What a pin records of where a `.eth` bundle came from. Throws for a site whose first hop is not a contenthash naming IPFS or Swarm content, or that has no CID root. */
export function contentAddressOf (provenance: SiteProvenance): ContentAddress {
  const first = provenance.pointers[0]
  const root = provenance.root
  if (first?.step !== 'contenthash' || root === undefined || 'identity' in root || root.kind === 'ddoc') throw new Error(`${provenance.host} was not mounted from a contenthash naming IPFS or Swarm content`)
  const via = first.pointer.kind
  if (via !== 'ipfs' && via !== 'ipns-key' && via !== 'dnslink' && via !== 'swarm') throw new Error(`${provenance.host} was not mounted from a contenthash naming IPFS or Swarm content`)
  const chain = first.provenance.via === 'chain' ? first.provenance : undefined
  // A pin with no node recorded says Helios proved it, so only another answer is written down.
  const answeredBy = chain === undefined || (chain.answeredBy.id === HELIOS.id && chain.answeredBy.proven) ? undefined : chain.answeredBy
  return {
    cid: root.cid,
    via,
    ...(chain === undefined ? {} : { block: chain.block }),
    ...(answeredBy === undefined ? {} : { answeredBy: { id: answeredBy.id, provider: answeredBy.provider, proven: answeredBy.proven } }),
    pointersVerified: pointerChainVerdict(provenance.pointers).verified
  }
}
