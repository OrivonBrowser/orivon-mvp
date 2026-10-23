import type { ContentAddress } from '../../broker/policy/pin.js'
import { pointerChainVerdict } from '../../protocols/resolution/pointer-chain.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/** What a pin records of where a `.eth` bundle came from. Throws for a site whose first hop is not a contenthash naming IPFS or Swarm content, or that has no CID root. */
export function contentAddressOf (provenance: SiteProvenance): ContentAddress {
  const first = provenance.pointers[0]
  const root = provenance.root
  if (first?.step !== 'contenthash' || root === undefined || root.kind === 'ddoc') throw new Error(`${provenance.host} was not mounted from a contenthash naming IPFS or Swarm content`)
  const via = first.pointer.kind
  if (via !== 'ipfs' && via !== 'ipns-key' && via !== 'dnslink' && via !== 'swarm') throw new Error(`${provenance.host} was not mounted from a contenthash naming IPFS or Swarm content`)
  const block = first.provenance.via === 'chain' ? first.provenance.block : undefined
  return {
    cid: root.cid,
    via,
    ...(block === undefined ? {} : { block }),
    pointersVerified: pointerChainVerdict(provenance.pointers).verified
  }
}
