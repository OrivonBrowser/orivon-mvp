// What a page's code asks of IPFS and Swarm through a standard code (`IPFS_0_1.get`, `SWARM_0_1.get`): the bytes of one file of
// content it names, read through the same verifying gatherers a website is mounted with, in a partition of the asking
// principal's own, so nothing it reads warms a name for a website or for another principal (the partition rule of `serve/sites.ts`).
// Every block is checked against its CID or chunk address before a byte of it is used, and a file past the limit is refused.

import { CID } from 'multiformats/cid'
import { ipfsSourceOf, rowTypeOf } from '../resolution/load-order.js'
import type { InstalledRows, LoadRow } from '../resolution/load-order.js'
import type { EntryStat, FolderEntries } from '../resolution/folder.js'
import type { MountedSite } from '../resolution/providers.js'
import { GatewaysOffered, ResolutionError } from '../resolution/records.js'
import { parseReference, referenceCid } from '../swarm/reference.js'
import type { SiteSource } from './serve/sites.js'
import { MAX_CODE_READ_BYTES, MAX_CONTENT_TYPE, clipMessage } from './protocol.js'
import type { CodeReply, FetchRoute, HostRequest } from './protocol.js'
import type { ServedFile } from './served-file.js'

type IpfsGet = Extract<HostRequest, { kind: 'ipfs-get' }>
type IpfsFolder = Extract<HostRequest, { kind: 'ipfs-folder' }>
type IpfsStat = Extract<HostRequest, { kind: 'ipfs-stat' }>
type SwarmGet = Extract<HostRequest, { kind: 'swarm-get' }>

/** How long a read, its mount included, may take in all. */
export const CODE_READ_DEADLINE_MS = 60_000
export const MAX_CODE_PATH = 1024
/** A principal's partition: its own, and printable. The host never reads for a partition a website could be in. A principal is at most 200 characters, behind a profile's name (`socks5:`, `direct:`) of at most 7. */
export const CODE_PARTITION = /^code:[\x21-\x7e]{1,207}$/

export const refuse = (reason: string): CodeReply<never> => ({ ok: false, failure: 'refused', reason: clipMessage(reason) })

const withoutLeadingSlash = (path: string): string => path.startsWith('/') ? path.slice(1) : path

/** The path of a request as the site is asked for it: from the root, each segment percent-encoded. */
function targetOf (path: string | undefined): string {
  const relative = withoutLeadingSlash(path ?? '')
  return relative === '' ? '/' : `/${relative.split('/').map(encodeURIComponent).join('/')}`
}

/** Whether `path` can only name a file inside the content: no dot segment, no empty segment, no control character, no query or fragment. One leading slash is the way a caller spells a path from the root and is allowed. */
export function pathRefusal (path: string | undefined): string | undefined {
  if (path === undefined) return undefined
  if (path.length > MAX_CODE_PATH) return `the path is longer than ${String(MAX_CODE_PATH)} characters`
  if (/[\x00-\x1f\x7f\\?#]/.test(path)) return 'the path holds a character it may not'
  const segments = withoutLeadingSlash(path).split('/')
  if (segments.some((segment) => segment === '.' || segment === '..')) return 'the path holds a dot segment'
  if (segments.slice(0, -1).some((segment) => segment === '')) return 'the path holds an empty segment'
  return undefined
}

/** `partition` is one a principal's code reads in, and `maxBytes` a limit this build can hold. */
export function codeReadRefusal (partition: string, maxBytes: number): string | undefined {
  if (!CODE_PARTITION.test(partition)) return 'a read is made only in the partition of the code that asks'
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_CODE_READ_BYTES) return `the limit must be between 1 and ${String(MAX_CODE_READ_BYTES)} bytes`
  return undefined
}

const FAILURES: Readonly<Record<string, 'not-found' | 'unverifiable' | 'refused'>> = { 'not-found': 'not-found', unverifiable: 'unverifiable', 'invalid-name': 'refused', unsupported: 'refused' }

/** What an error in a read means for the caller: a lie is `unverifiable`, a missing path `not-found`, a source that could not serve `unavailable`. */
export function codeFailure (error: unknown): CodeReply<never> {
  // A not-found error echoes the path the page chose, which percent-encoding can make nine times as long.
  const reason = clipMessage(error instanceof Error ? error.message : String(error))
  if (error instanceof GatewaysOffered) return { ok: false, failure: 'unavailable', reason: clipMessage(`${error.message}; a read for code never goes to public gateways`) }
  if (error instanceof ResolutionError) return { ok: false, failure: FAILURES[error.failure] ?? 'unavailable', reason }
  return { ok: false, failure: 'unavailable', reason }
}

/** Stops a body nobody will read, so what feeds it stops too. */
async function release (body: AsyncIterable<Uint8Array>): Promise<void> {
  await body[Symbol.asyncIterator]().return?.()
}

/**
 * The load order the reads of a principal's code walk. A read for code has no yes of the person's, so it never reaches a server of someone else's
 * choosing it was not meant for: while the person's node is their IPFS source, the gateways and every IPFS source an installed integration brought
 * are Off, whatever the node does and wherever the person placed those rows; a Swarm source an installed integration brought is always Off, since
 * Swarm is read from the node Orivon runs. Otherwise the order is theirs.
 */
export function codeOrderOf (order: readonly LoadRow[], installed: InstalledRows = {}): readonly LoadRow[] {
  const nodeIsSource = ipfsSourceOf(order) === 'node'
  const remote = (id: string): boolean => {
    if (id === 'ipfs-gateways') return nodeIsSource
    const type = rowTypeOf(id, installed)
    return Object.hasOwn(installed, id) && (type === 'bzz' || (type === 'ipfs' && nodeIsSource))
  }
  if (!order.some((row) => remote(row.id))) return order
  return order.map((row) => remote(row.id) ? { id: row.id, mode: 'off' as const } : row)
}

/** The file at `path` (the content's root when there is none) of the site `site`, held to `maxBytes`, with the content type the source gave a path that has no extension. Throws a ResolutionError when the path cannot be opened. */
export async function readSiteFile (site: Pick<MountedSite, 'open'>, path: string | undefined, maxBytes: number, signal: AbortSignal): Promise<CodeReply<ServedFile>> {
  const file = await site.open(targetOf(path), undefined, signal)
  if (file.listing === true) {
    await release(file.body)
    return refuse('that names a folder, not a file')
  }
  if (file.size > maxBytes) {
    await release(file.body)
    return { ok: false, failure: 'limit', reason: `the file is ${String(file.size)} bytes, over the limit of ${String(maxBytes)}` }
  }
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of file.body) {
    total += chunk.length
    if (total > maxBytes) return { ok: false, failure: 'limit', reason: `the file is longer than the limit of ${String(maxBytes)} bytes` }
    chunks.push(chunk)
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length }
  return { ok: true, bytes, servedPath: file.servedPath, ...(file.contentType !== undefined && { contentType: file.contentType }) }
}

/** What a read that threw means for the caller, `signal` being the read's own: a read that was stopped says only that, and a lie found meanwhile still says so. */
export function readFailure (error: unknown, signal: AbortSignal): CodeReply<never> {
  // What comes after the read was stopped (cancelled, or out of time) says only that: the libraries wrap an abort in whatever they know.
  if (signal.aborted && !(error instanceof ResolutionError && error.failure === 'unverifiable')) return { ok: false, failure: 'unavailable', reason: 'the read was stopped before it finished' }
  return codeFailure(error)
}

/** The file with its path and type only where a reply of the host may carry them: one past the bounds is left out, never a reason to lose the file. */
function boundedFile ({ bytes, servedPath, contentType }: ServedFile): ServedFile {
  return {
    bytes,
    ...(servedPath !== undefined && servedPath.length <= MAX_CODE_PATH && { servedPath }),
    ...(contentType !== undefined && contentType.length <= MAX_CONTENT_TYPE && /^[\x20-\x7e]+$/.test(contentType) && { contentType })
  }
}

/** The file at `path` (the content's root when there is none) of the site `host` names, read in `partition` and held to `maxBytes`. */
export async function readCodeFile (sites: SiteSource, host: string, partition: string, route: FetchRoute | undefined, path: string | undefined, maxBytes: number, signal = AbortSignal.timeout(CODE_READ_DEADLINE_MS)): Promise<CodeReply<ServedFile>> {
  try {
    const { site } = await sites.get(host, partition, route, undefined, undefined, undefined, undefined, signal)
    const read = await readSiteFile(site, path, maxBytes, signal)
    return read.ok ? { ok: true, ...boundedFile(read) } : read
  } catch (error) {
    return readFailure(error, signal)
  }
}

/** The CID in the one spelling a host label can carry: base32 CIDv1, lowercase. */
export function canonicalCid (text: string): string | undefined {
  try {
    const cid = CID.parse(text)
    return cid.version === 1 && cid.toString() === text ? text : undefined
  } catch {
    return undefined
  }
}

/** The read's own deadline, and the end of the shell's interest when it is given: a read nobody waits for fetches nothing more. */
export const readSignal = (cancelled: AbortSignal | undefined): AbortSignal =>
  cancelled === undefined ? AbortSignal.timeout(CODE_READ_DEADLINE_MS) : AbortSignal.any([cancelled, AbortSignal.timeout(CODE_READ_DEADLINE_MS)])

export async function ipfsGet (request: IpfsGet, sites: SiteSource, cancelled?: AbortSignal): Promise<CodeReply<ServedFile>> {
  const refusal = codeReadRefusal(request.partition, request.maxBytes) ?? pathRefusal(request.path)
  if (refusal !== undefined) return refuse(refusal)
  const cid = canonicalCid(request.cid)
  if (cid === undefined) return refuse('the CID is not a base32 CIDv1')
  return await readCodeFile(sites, `${cid}.ipfs.orivon`, request.partition, request.route, request.path, request.maxBytes, readSignal(cancelled))
}

/** What `path` of the content `cid` names holds, read in the asking principal's own partition: a file, or the typed entries of a folder. */
export async function ipfsFolder (request: IpfsFolder, sites: SiteSource, cancelled?: AbortSignal): Promise<CodeReply<FolderEntries>> {
  const refusal = (CODE_PARTITION.test(request.partition) ? undefined : 'a read is made only in the partition of the code that asks') ?? pathRefusal(request.path)
  if (refusal !== undefined) return refuse(refusal)
  const cid = canonicalCid(request.cid)
  if (cid === undefined) return refuse('the CID is not a base32 CIDv1')
  const signal = readSignal(cancelled)
  try {
    const { site } = await sites.get(`${cid}.ipfs.orivon`, request.partition, request.route, undefined, undefined, undefined, undefined, signal)
    if (site.folder === undefined) return { ok: false, failure: 'unavailable', reason: 'this content cannot be listed as a folder' }
    return { ok: true, ...(await site.folder(targetOf(request.path), signal)) }
  } catch (error) {
    return readFailure(error, signal)
  }
}

/** Whether `path` of the content `cid` names is a file or a folder, and its size, read in the asking principal's own partition. A mount that cannot say (no `stat`) is measured by reading the file, as far as a read may, and a folder it cannot read is refused. */
export async function ipfsStat (request: IpfsStat, sites: SiteSource, cancelled?: AbortSignal): Promise<CodeReply<EntryStat>> {
  const refusal = (CODE_PARTITION.test(request.partition) ? undefined : 'a read is made only in the partition of the code that asks') ?? pathRefusal(request.path)
  if (refusal !== undefined) return refuse(refusal)
  const cid = canonicalCid(request.cid)
  if (cid === undefined) return refuse('the CID is not a base32 CIDv1')
  const signal = readSignal(cancelled)
  try {
    const { site } = await sites.get(`${cid}.ipfs.orivon`, request.partition, request.route, undefined, undefined, undefined, undefined, signal)
    if (site.stat === undefined) {
      const read = await readSiteFile(site, request.path, MAX_CODE_READ_BYTES, signal)
      return read.ok ? { ok: true, kind: 'file', size: read.bytes.byteLength } : read
    }
    return { ok: true, ...(await site.stat(targetOf(request.path), signal)) }
  } catch (error) {
    return readFailure(error, signal)
  }
}

export async function swarmGet (request: SwarmGet, sites: SiteSource, cancelled?: AbortSignal): Promise<CodeReply<{ bytes: Uint8Array }>> {
  const refusal = codeReadRefusal(request.partition, request.maxBytes) ?? pathRefusal(request.path)
  if (refusal !== undefined) return refuse(refusal)
  const reference = parseReference(request.reference)
  if (reference === undefined) return refuse('the reference is not a Swarm reference')
  return await readCodeFile(sites, `${referenceCid(reference)}.bzz.orivon`, request.partition, request.route, request.path, request.maxBytes, readSignal(cancelled))
}
