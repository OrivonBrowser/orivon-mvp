// What a page's code asks of IPFS through `IPFS_0_1` and `IPFS_0_2` (`get`, `stat`, and the typed entries of a folder): the bytes, size and entries of content a CID names, read through the
// verifying gatherer a page gives, in the space of the site the call serves (`IntegrationCallContext.partition`), so nothing one site reads warms a block for another.
// Every block is checked against its CID before a byte of it is used, a path never leaves the content, and one file is at most 4 MiB. The node's page gives the gatherer over the node on this computer and
// nowhere else, so its read asks no gateway, whatever the person's order of sources says; the page that reads for a site on a tunnel gives the gateways' (`../tunnel/`).
import { CID } from 'multiformats/cid'
import type { IpfsGatherer, IpfsSite } from '../library/gatherer.js'
import { ipfsContentPointer } from '../library/pointers.js'
import type { EntryStat, FolderEntries } from '../../../protocols/resolution/folder.js'
import type { MountedSite } from '../../../protocols/resolution/providers.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import { Slots } from '../../../protocols/resolution/slots.js'
import { MAX_CODE_READ_BYTES, clipMessage } from '../../../protocols/verifier-host/protocol.js'
import type { CodeReply } from '../../../protocols/verifier-host/protocol.js'

/** How long a read, its mount included, may take in all. */
export const READ_DEADLINE_MS = 60_000
export const MAX_PATH = 1024
/** A space as the browser stamps it: the base64url of a SHA-256, which names no origin. */
export const SPACE = /^[A-Za-z0-9_-]{43}$/
/** A principal's file reads that find their content at once, and every principal's together: one that asks for blocks nobody serves holds half, so another keeps the rest. */
export const MAX_MOUNTS_PER_SPACE = 16
export const MAX_MOUNTS = 2 * MAX_MOUNTS_PER_SPACE
/** How long a read waits for its turn before it is refused `limit`: under the shortest deadline of the functions that wait (15 s), so a read nobody began is never a `timeout`. */
export const TURN_WAIT_MS = 10_000

/** A read that got no turn: the caller is told `limit`, since nothing was asked of anyone. */
export class NoTurn extends Error {
  constructor () { super('the reads running already took too long for this one to start; ask again with fewer at once') }
}

/** The CID in the one spelling a read takes: base32 CIDv1, lowercase. Any other spelling of the same content is refused, so one content has one name in every table and key. */
export function canonicalCid (text: string): string | undefined {
  try {
    const cid = CID.parse(text)
    return cid.version === 1 && cid.toString() === text ? text : undefined
  } catch {
    return undefined
  }
}

const refuse = (reason: string): CodeReply<never> => ({ ok: false, failure: 'refused', reason: clipMessage(reason) })
const withoutLeadingSlash = (path: string): string => path.startsWith('/') ? path.slice(1) : path

/** The path of a request as the content is asked for it: from the root, each segment percent-encoded. */
function targetOf (path: string | undefined): string {
  const relative = withoutLeadingSlash(path ?? '')
  return relative === '' ? '/' : `/${relative.split('/').map(encodeURIComponent).join('/')}`
}

/** Whether `path` can only name a file inside the content: no dot segment, no empty segment, no control character, no query or fragment. One leading slash is how a caller spells a path from the root. */
export function pathRefusal (path: string | undefined): string | undefined {
  if (path === undefined) return undefined
  if (path.length > MAX_PATH) return `the path is longer than ${String(MAX_PATH)} characters`
  if (/[\x00-\x1f\x7f\\?#]/.test(path)) return 'the path holds a character it may not'
  const segments = withoutLeadingSlash(path).split('/')
  if (segments.some((segment) => segment === '.' || segment === '..')) return 'the path holds a dot segment'
  if (segments.slice(0, -1).some((segment) => segment === '')) return 'the path holds an empty segment'
  return undefined
}

const FAILURES: Readonly<Record<string, 'not-found' | 'unverifiable' | 'refused'>> = { 'not-found': 'not-found', unverifiable: 'unverifiable', 'invalid-name': 'refused', unsupported: 'refused' }

/** What an error in a read means for the caller: a lie is `unverifiable`, a missing path `not-found`, a source that could not serve `unavailable`. */
export function codeFailure (error: unknown): CodeReply<never> {
  // A not-found error echoes the path the page chose, which percent-encoding can make nine times as long.
  const reason = clipMessage(error instanceof Error ? error.message : String(error))
  if (error instanceof ResolutionError) return { ok: false, failure: FAILURES[error.failure] ?? 'unavailable', reason }
  return { ok: false, failure: 'unavailable', reason }
}

/** What a read that threw means for the caller, `signal` being the read's own: a read that was stopped says only that, and a lie found meanwhile still says so. */
export function readFailure (error: unknown, signal: AbortSignal): CodeReply<never> {
  if (error instanceof NoTurn) return { ok: false, failure: 'limit', reason: error.message }
  if (signal.aborted && !(error instanceof ResolutionError && error.failure === 'unverifiable')) return { ok: false, failure: 'unavailable', reason: 'the read was stopped before it finished' }
  return codeFailure(error)
}

/** The read's own deadline, and the end of the caller's interest when it is given: a read nobody waits for fetches nothing more. */
export const readSignal = (cancelled: AbortSignal | undefined): AbortSignal =>
  cancelled === undefined ? AbortSignal.timeout(READ_DEADLINE_MS) : AbortSignal.any([cancelled, AbortSignal.timeout(READ_DEADLINE_MS)])

/** Stops a body nobody will read, so what feeds it stops too. */
async function release (body: AsyncIterable<Uint8Array>): Promise<void> {
  await body[Symbol.asyncIterator]().return?.()
}

export interface ReadFile { readonly bytes: Uint8Array, readonly servedPath?: string, readonly contentType?: string }

/** The file at `path` (the content's root when there is none) of `site`, held to `maxBytes`. Throws a ResolutionError when the path cannot be opened. */
export async function readSiteFile (site: Pick<MountedSite, 'open'>, path: string | undefined, maxBytes: number, signal: AbortSignal): Promise<CodeReply<ReadFile>> {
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
  return { ok: true, bytes, ...(file.servedPath !== undefined && { servedPath: file.servedPath }), ...(file.contentType !== undefined && { contentType: file.contentType }) }
}

export interface ReadDeps {
  /** The verifying gatherer a page reads through: over the node's endpoint alone for the node's page. */
  readonly reader: Pick<IpfsGatherer, 'mount'>
  /** Starts the node unless it runs: a read through the node wakes it by connecting, and this is for the idle clock to start again. */
  readonly touch?: () => void
}

/**
 * Bounds what runs at once: a space holds `perSpace`, every space together `inAll`, and the rest of a space's reads wait in a queue of its own, so one site that asks for what nobody serves
 * delays only itself. A read that has no turn within `waitMs` is refused.
 */
export class MountGate {
  private readonly all: Slots
  private readonly own = new Map<string, { readonly slots: Slots, held: number }>()

  constructor (private readonly perSpace = MAX_MOUNTS_PER_SPACE, inAll = MAX_MOUNTS, private readonly waitMs = TURN_WAIT_MS) {
    this.all = new Slots(inAll)
  }

  async run<T> (space: string, task: () => Promise<T>, signal: AbortSignal): Promise<T> {
    let entry = this.own.get(space)
    if (entry === undefined) { entry = { slots: new Slots(this.perSpace), held: 0 }; this.own.set(space, entry) }
    const mine = entry
    mine.held++
    const given = new AbortController()
    const timer = setTimeout(() => { given.abort(new NoTurn()) }, this.waitMs)
    const waiting = AbortSignal.any([signal, given.signal])
    const begin = async (): Promise<T> => { clearTimeout(timer); return await task() }
    try {
      // The space's own place first, then the shared one, so a queued read of one site never holds a place the others could use.
      return await mine.slots.run(async () => await this.all.run(begin, waiting), waiting)
    } finally {
      clearTimeout(timer)
      if (--mine.held === 0) this.own.delete(space)
    }
  }
}

/** The site `cid` names, mounted through the node's gatherer in `space`. Only the node is asked: the record is a content id and the gatherer has no other source. */
async function mountOf (deps: ReadDeps, gate: MountGate, space: string | undefined, cid: string, signal: AbortSignal): Promise<IpfsSite> {
  const record: NameRecord = { type: 'contenthash', pointer: ipfsContentPointer(cid), provenance: { via: 'address' } }
  deps.touch?.()
  return await gate.run(space ?? '', async () => await deps.reader.mount(cid, [record], signal, space), signal)
}

/** `space` is a stamp the browser made, or none for a caller that serves no site (the node then keeps nothing for the read); `cid` is a base32 CIDv1: the refusal, or the CID. */
function target (space: string | undefined, cid: string, path: string | undefined): { readonly cid: string } | CodeReply<never> {
  if (space !== undefined && !SPACE.test(space)) return refuse('a read is made only in the space of the site that asks')
  const refusal = pathRefusal(path)
  if (refusal !== undefined) return refuse(refusal)
  const canonical = canonicalCid(cid)
  if (canonical === undefined) return refuse('the CID is not a base32 CIDv1')
  return { cid: canonical }
}

const isRefusal = (value: { readonly cid: string } | CodeReply<never>): value is CodeReply<never> => 'ok' in value

export interface Reads {
  readonly get: (space: string | undefined, cid: string, path: string | undefined, maxBytes: number, cancelled?: AbortSignal) => Promise<CodeReply<ReadFile>>
  readonly folder: (space: string | undefined, cid: string, path: string | undefined, cancelled?: AbortSignal) => Promise<CodeReply<FolderEntries>>
  readonly stat: (space: string | undefined, cid: string, path: string | undefined, cancelled?: AbortSignal) => Promise<CodeReply<EntryStat>>
}

export function createReads (deps: ReadDeps, gate = new MountGate()): Reads {
  return {
    async get (space, cid, path, maxBytes, cancelled) {
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_CODE_READ_BYTES) return refuse(`the limit must be between 1 and ${String(MAX_CODE_READ_BYTES)} bytes`)
      const named = target(space, cid, path)
      if (isRefusal(named)) return named
      const signal = readSignal(cancelled)
      try {
        return await readSiteFile(await mountOf(deps, gate, space, named.cid, signal), path, maxBytes, signal)
      } catch (error) {
        return readFailure(error, signal)
      }
    },

    /** What `path` of the content holds: a file, or the typed entries of a folder. */
    async folder (space, cid, path, cancelled) {
      const named = target(space, cid, path)
      if (isRefusal(named)) return named
      const signal = readSignal(cancelled)
      try {
        const site = await mountOf(deps, gate, space, named.cid, signal)
        if (site.folder === undefined) return { ok: false, failure: 'unavailable', reason: 'this content cannot be listed as a folder' }
        return { ok: true, ...(await site.folder(targetOf(path), signal)) }
      } catch (error) {
        return readFailure(error, signal)
      }
    },

    /** Whether `path` is a file or a folder, and its size. A mount that cannot say (no `stat`) is measured by reading the file, as far as a read may, and a folder it cannot read is refused. */
    async stat (space, cid, path, cancelled) {
      const named = target(space, cid, path)
      if (isRefusal(named)) return named
      const signal = readSignal(cancelled)
      try {
        const site = await mountOf(deps, gate, space, named.cid, signal)
        if (site.stat === undefined) {
          const read = await readSiteFile(site, path, MAX_CODE_READ_BYTES, signal)
          return read.ok ? { ok: true, kind: 'file', size: read.bytes.byteLength } : read
        }
        return { ok: true, ...(await site.stat(targetOf(path), signal)) }
      } catch (error) {
        return readFailure(error, signal)
      }
    }
  }
}
