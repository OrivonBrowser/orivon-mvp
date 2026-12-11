import { CID_PATTERN, identityOfCid } from '../../broker/policy/pin.js'
import type { ContentAddress } from '../../broker/policy/pin.js'
import { readPointerOf } from '../../protocols/resolution/record-address.js'
import { HELIOS, pinnedRootId } from '../../protocols/resolution/records.js'
import type { ContentIdentity, ContentPointer, ContentRoot } from '../../protocols/resolution/records.js'
import { checkReport } from '../../standards/record-identity.js'
import { pointerChainVerdict } from '../../protocols/resolution/pointer-chain.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/**
 * The CID a pin may record for a mounted site, or undefined when its root names none (a DDOC bundle's hash is no CID). A root that is an identity (a site an installed
 * reader read: the IPFS and Swarm readers are such) names a CID only when the walk marked the answer `verified` (the reader's protocol declares that record type its identity, and it
 * reported the identity the record itself names outright, so the pin's CID is the one the contenthash holds) and the record's own pointer is that CID. A DNS name's value the browser read itself
 * names its content outright, as a record of it does (`readPointerOf`), so the pin keeps that CID, and the hop through DNS stays in the chain, which is then not verified. A key's latest
 * value only a reader could read is that reader's word: the pin keeps the CID the reader reported for the key when the walk named the reader (`ServedFrom.keyedBy`), and records its row (`ContentAddress.reader`), so that what the reader
 * is rated at limits the page, and `keyedByReader` says the chain from the key to the CID was never checked here. Any other reader's word about a CID the record does not name is not a content address the pin may keep.
 */
function pinnedCid (provenance: SiteProvenance, root: ContentRoot | ContentIdentity, pointer: ContentPointer): { readonly cid: string, readonly keyedByReader?: { readonly row: string } } | undefined {
  if (!('identity' in root)) return undefined
  const served = provenance.servedFrom
  if (served?.record === undefined) return undefined
  const read = readPointerOf(served.record, pointer, provenance.pointers)
  // The reader's word for a key is no check of the bytes (`checks` stays `unchecked`): the walk names the reader on the answer (`ServedFrom.keyedBy`), and that is what the pin rests on.
  if (read.pointer.kind === 'ipns-key') {
    const report = checkReport(served.record, { pointer: read.pointer }, root, read.followed)
    const cid = pinnedRootId(root)
    return served.keyedBy !== undefined && report.ok && root.identity.startsWith('cid:') && CID_PATTERN.test(cid) ? { cid, keyedByReader: { row: served.keyedBy.id } } : undefined
  }
  if (served.checks !== 'verified' || (read.pointer.kind !== 'ipfs' && read.pointer.kind !== 'swarm')) return undefined
  const report = checkReport(served.record, { pointer: read.pointer }, root, read.followed)
  return report.ok && report.fixed ? { cid: read.pointer.cid } : undefined
}

/**
 * What each kind of pointer a pin may be made of says about its content: the record type that reads it and how the name led there. Until a pointer carries its own record type
 * this is where today's kinds are told apart for a pin; a kind not listed is no content a pin may keep.
 */
const WAYS: ReadonlyMap<string, { readonly type: string, readonly via: ContentAddress['via'] }> = new Map([
  ['ipfs', { type: 'ipfs', via: 'content' }],
  ['swarm', { type: 'bzz', via: 'content' }],
  ['ipns-key', { type: 'ipfs', via: 'key' }],
  ['dnslink', { type: 'ipfs', via: 'dnslink' }]
])

/** Whether the name's first hop names a key: the value of the key is then what the reader said, nothing the browser read or the record fixes. */
export function namesKey (provenance: Pick<SiteProvenance, 'pointers'>): boolean {
  const first = provenance.pointers[0]
  return first?.step === 'contenthash' && first.pointer.kind === 'ipns-key'
}

/**
 * What a pin records of where a `.eth` bundle came from: undefined for a site loaded from a record that names a web server, which is not content-addressed
 * (the loader then treats the name as a hosted site). Throws for a site whose first hop is not a contenthash naming IPFS or Swarm content, or that has no CID a verified reader reported,
 * and for one loaded over plain HTTP that no hash tree anchors: anyone on the path can swap such a bundle, and nothing would detect it.
 * The answer of any name resolver is kept, with the registry id of the row that said it (`rowOf` gives it for the handle main gave the host, `SiteProvenance.nameRow`), its word on its proof and the nodes its reads
 * went through: what the pin records is who answered, and what holds the page afterwards is that row's rating (`pinnedNameEvidence`). A name no row of main's list can be tied to is refused, since there would be
 * nothing to hold the page to: a mount that names a row main gave no reply for never reaches here (`creditsUnaskedRow`), and one that names none is refused whole.
 */
export function contentAddressOf (provenance: SiteProvenance, rowOf: (nameRow: string) => { readonly row: string } | undefined = () => undefined): ContentAddress | undefined {
  const first = provenance.pointers[0]
  if (first?.step === 'contenthash' && first.pointer.kind === 'url') {
    const root = provenance.root
    const anchored = root !== undefined && !('identity' in root)
    if (first.pointer.scheme === 'http' && !anchored) throw new Error(`${provenance.host} came over plain HTTP, and a bundle that crossed the network in clear text is never installed`)
    return undefined
  }
  const root = provenance.root
  const kept = first?.step !== 'contenthash' || root === undefined ? undefined : pinnedCid(provenance, root, first.pointer)
  if (first?.step !== 'contenthash' || kept === undefined) throw new Error(`${provenance.host} was not mounted from a contenthash naming IPFS or Swarm content`)
  const said = first.provenance.via === 'integration' ? first.provenance : undefined
  const row = said === undefined || provenance.nameRow === undefined ? undefined : rowOf(provenance.nameRow)?.row
  if (said !== undefined && row === undefined) throw new Error(`${provenance.host} was named by a name resolver this browser holds no row for, so its answer is not kept`)
  const way = WAYS.get(first.pointer.kind)
  if (way === undefined) throw new Error(`${provenance.host} was not mounted from a contenthash naming IPFS or Swarm content`)
  // Only the text records a bundle may come from are written down; the owner's contenthash is what a pin without a record means.
  const record = first.record === 'ipfs' || first.record === 'bzz' ? first.record : undefined
  const chain = first.provenance.via === 'chain' ? first.provenance : undefined
  // A pin with no node recorded says Helios proved it, so only another answer is written down.
  const answeredBy = chain === undefined || (chain.answeredBy.id === HELIOS.id && chain.answeredBy.proven) ? undefined : chain.answeredBy
  const block = chain?.block ?? said?.block
  return {
    identity: identityOfCid(kept.cid),
    type: way.type,
    via: way.via,
    ...(record === undefined ? {} : { record }),
    ...(block === undefined ? {} : { block }),
    ...(answeredBy === undefined ? {} : { answeredBy: { id: answeredBy.id, provider: answeredBy.provider, proven: answeredBy.proven } }),
    ...(said === undefined || row === undefined ? {} : { resolver: { row, provider: said.provider, proven: said.proven, ...(said.provedBy === undefined || said.provedBy.length === 0 ? {} : { provedBy: said.provedBy }) } }),
    ...(kept.keyedByReader === undefined ? {} : { reader: kept.keyedByReader }),
    pointersVerified: kept.keyedByReader === undefined && pointerChainVerdict(provenance.pointers).verified
  }
}
