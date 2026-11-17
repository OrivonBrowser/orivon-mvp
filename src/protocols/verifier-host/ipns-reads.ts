// What the code of a principal reads of an IPNS name through a standard code (`IPFS_0_3.resolve` and `nameGet`): the content the name points at
// now, found as the address bar finds it for `ipns://<key>` (the same resolver, the same record checks, the same sequence floor) in a partition
// of the principal's own. Only a key is read: a DNSLink name would send a query of the page's choosing to a DNS server of its choosing, and the
// record of a DNS name is signed by no one. See DESIGN.md for why.

import { rootId } from '../resolution/records.js'
import type { MountedSite } from '../resolution/providers.js'
import { canonicalKey } from '../ipfs/names.js'
import { MAX_CODE_READ_BYTES } from './protocol.js'
import type { CodeReply, FetchRoute, HostReplies, HostRequest } from './protocol.js'
import { codeReadRefusal, pathRefusal, readFailure, readSignal, readSiteFile, refuse } from './code-reads.js'
import type { ServedFile } from './served-file.js'
import type { SiteRecord } from './serve/sites.js'

type IpnsGet = Extract<HostRequest, { kind: 'ipns-get' }>
type IpnsResolve = Extract<HostRequest, { kind: 'ipns-resolve' }>

/** The mounts a name is proved in now and not read from a mount kept for a page load: a name that was updated is read as it is, not as it was two minutes ago. */
export interface NameSites {
  proveNow: (host: string, partition: string, route?: FetchRoute) => Promise<SiteRecord>
}

/** The longest an IPNS key can be as one host label. */
const MAX_KEY_LABEL = 63

/** The host the address bar serves `ipns://<key>` at, or why `name` is no key this read takes: the one canonical spelling of a key (base36, as the node and the address bar write it), so one name is one mount. */
export function ipnsHostOf (name: string): { readonly host: string } | { readonly refusal: string } {
  if (name.length === 0 || name.length > MAX_KEY_LABEL || name.includes('.')) return { refusal: 'an IPNS name is a key in base36, not a DNS name' }
  if (canonicalKey(name) !== name) return { refusal: 'the IPNS name is not a key in its canonical base36 spelling' }
  return { host: `${name}.ipns.orivon` }
}

/** What the mount of `site` says of the record it followed: its sequence when the browser checked the record itself, otherwise why this read does not take it. */
function checkedRecord (site: MountedSite, key: string): { readonly sequence: bigint } | string {
  const hop = site.pointers.find((step) => step.step === 'ipns-record' && step.key === key)
  // A source that runs as a page can say it followed a hop it checked nothing of: that is its word, and no read for code takes it.
  if (site.servedFrom?.checks !== 'verified' || hop?.step !== 'ipns-record' || hop.viaSource !== undefined) return 'the record of the name was not checked by the browser'
  return { sequence: hop.sequence }
}

const unverified = (reason: string): CodeReply<never> => ({ ok: false, failure: 'unverifiable', reason })

/** The current content of `name` read for `partition`, or the reply that ends the read. */
async function proven (request: IpnsGet | IpnsResolve, sites: NameSites): Promise<{ readonly site: MountedSite, readonly sequence: bigint } | CodeReply<never>> {
  const named = ipnsHostOf(request.name)
  if ('refusal' in named) return refuse(named.refusal)
  const { site } = await sites.proveNow(named.host, request.partition, request.route)
  const record = checkedRecord(site, request.name)
  return typeof record === 'string' ? unverified(record) : { site, sequence: record.sequence }
}

/** The file at `path` (the root when there is none) of the content the IPNS key `name` points at now, held to `maxBytes`. */
export async function ipnsGet (request: IpnsGet, sites: NameSites, cancelled?: AbortSignal): Promise<CodeReply<ServedFile>> {
  const refusal = codeReadRefusal(request.partition, request.maxBytes) ?? pathRefusal(request.path)
  if (refusal !== undefined) return refuse(refusal)
  const signal = readSignal(cancelled)
  try {
    const found = await proven(request, sites)
    if ('ok' in found) return found
    const read = await readSiteFile(found.site, request.path, request.maxBytes, signal)
    return read.ok ? { ok: true, bytes: read.bytes } : read
  } catch (error) {
    return readFailure(error, signal)
  }
}

/** The content id the IPNS key `name` points at now, and the sequence of the record that says so, when it is one a number holds. */
export async function ipnsResolve (request: IpnsResolve, sites: NameSites, cancelled?: AbortSignal): Promise<HostReplies['ipns-resolve']> {
  const refusal = codeReadRefusal(request.partition, MAX_CODE_READ_BYTES)
  if (refusal !== undefined) return refuse(refusal)
  const signal = readSignal(cancelled)
  try {
    const found = await proven(request, sites)
    if ('ok' in found) return found
    const { root } = found.site
    if (root === undefined || 'identity' in root || root.kind !== 'ipfs') return unverified('the name does not point at IPFS content')
    return { ok: true, cid: rootId(root), ...(found.sequence <= BigInt(Number.MAX_SAFE_INTEGER) && { sequence: Number(found.sequence) }) }
  } catch (error) {
    return readFailure(error, signal)
  }
}
