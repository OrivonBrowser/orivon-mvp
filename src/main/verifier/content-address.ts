import type { ContentAddress } from '../../broker/policy/pin.js'
import { HELIOS } from '../../protocols/resolution/records.js'
import { pointerChainVerdict } from '../../protocols/resolution/pointer-chain.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/**
 * What a pin records of where a `.eth` bundle came from: undefined for a site loaded from a record that names a web server, which is not content-addressed
 * (the loader then treats the name as a hosted site). Throws for a site whose first hop is not a contenthash naming IPFS or Swarm content, or that has no CID root.
 */
export function contentAddressOf (provenance: SiteProvenance): ContentAddress | undefined {
  const first = provenance.pointers[0]
  if (first?.step === 'contenthash' && first.pointer.kind === 'url') return undefined
  const root = provenance.root
  if (first?.step !== 'contenthash' || root === undefined || 'identity' in root || root.kind === 'ddoc') throw new Error(`${provenance.host} was not mounted from a contenthash naming IPFS or Swarm content`)
  const via = first.pointer.kind
  if (via !== 'ipfs' && via !== 'ipns-key' && via !== 'dnslink' && via !== 'swarm') throw new Error(`${provenance.host} was not mounted from a contenthash naming IPFS or Swarm content`)
  // Only the text records a bundle may come from are written down; the owner's contenthash is what a pin without a record means.
  const record = first.record === 'ipfs' || first.record === 'bzz' ? first.record : undefined
  const chain = first.provenance.via === 'chain' ? first.provenance : undefined
  // A pin with no node recorded says Helios proved it, so only another answer is written down.
  const answeredBy = chain === undefined || (chain.answeredBy.id === HELIOS.id && chain.answeredBy.proven) ? undefined : chain.answeredBy
  return {
    cid: root.cid,
    via,
    ...(record === undefined ? {} : { record }),
    ...(chain === undefined ? {} : { block: chain.block }),
    ...(answeredBy === undefined ? {} : { answeredBy: { id: answeredBy.id, provider: answeredBy.provider, proven: answeredBy.proven } }),
    pointersVerified: pointerChainVerdict(provenance.pointers).verified
  }
}
