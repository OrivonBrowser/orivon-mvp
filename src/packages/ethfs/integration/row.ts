// The three functions of `PROTOCOL_0_1` for `eth://`, over the EthFS library: `canonical` spells an address one way, `mount` reads the file the address names and holds it
// under an id, `read` answers a slice of it. Each call is given the Ethereum reads of that call (`context.use`), so a read is made as the call that needs it; what a mount keeps
// between calls is the file, held here under an id only this page can read back. A refusal that is the file's or the address's is an answer that says so; Ethereum not answering is
// thrown, which the browser reads as the integration being unable to answer now.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { DATA_OFFSET } from './library/file.js'
import type { EthfsLimits } from './library/limits.js'
import { withLimits } from './library/limits.js'
import { readEthfsFile } from './library/read.js'
import { EthfsRefused } from './library/refused.js'
import { contentTypeOfFile, fileOfStored } from './library/stored.js'
import { pathSegments } from '../../../protocols/resolution/path-segments.js'
import { parseEthUrl } from '../../../protocols/resolution/pointer-text.js'
import { ethereumReads, EthereumUnavailable } from './ethereum.js'
import { ETHFS_RECORD, ETHFS_SCHEME } from './declaration.js'
import { ETHEREUM_SOURCE, FileReading, servedLine } from './lines.js'
import type { Served } from './lines.js'

/** The longest detail a mount carries (`PROTOCOL_0_1`). */
const MAX_DETAIL = 140
/** The most of a name an answer repeats, so the words that say the form fit the 140 characters a refusal may have. */
const MAX_SHOWN_NAME = 24
/** The files remembered at once, and the bytes they may hold together: the oldest goes first. */
export const MAX_MOUNTS = 64
export const KEPT_BYTES = 64 * 1024 * 1024

/** What a refusal of the library means about a read an unproven answer may have falsified: a changed chunk, a code that is no File, an address with no code. */
const MAY_BE_A_NODE_LYING = new Set<string>(['mismatch', 'bad-answer', 'out-of-bounds', 'not-a-file', 'not-found', 'unverifiable'])

const clip = (text: string): string => text.length <= MAX_DETAIL ? text : `${text.slice(0, MAX_DETAIL - 1)}…`

const refuse = (message: string): Error => Object.assign(new Error(message), { code: 'invalid' })

export interface RowOptions {
  /** Mints the id of a mount; the default is random. */
  readonly newMountId?: () => string
  readonly maxMounts?: number
  /** The bytes of files kept between calls, all mounts together. */
  readonly keptBytes?: number
  readonly limits?: Partial<EthfsLimits>
  /** The clock the pace of the lines a watched load shows follows. Default: the system's. */
  readonly now?: () => number
}

interface Mounted {
  readonly file: Uint8Array
  readonly contentType: string | undefined
  readonly served: Served
}

/** A file as it was read: `version` is set for one no address commits to, and says which bytes they were. */
interface Read {
  readonly file: Uint8Array
  readonly served: Served
  readonly version?: string
}

type MountAnswer =
  | { readonly mountId: string, readonly identity: string | null, readonly version?: string, readonly problem: null, readonly detail: null }
  | { readonly mountId: null, readonly identity: null, readonly problem: 'not-found' | 'unavailable' | 'unsupported' | 'refused', readonly detail: string }

export type EthfsRow = {
  readonly canonical: (context: IntegrationCallContext, scheme: unknown, name: unknown) => Promise<unknown>
  readonly mount: (context: IntegrationCallContext, scheme: unknown, name: unknown, partition: unknown) => Promise<unknown>
  readonly read: (context: IntegrationCallContext, mountId: unknown, path: unknown, query: unknown, offset: unknown, length: unknown) => Promise<unknown>
}

async function digestOf (bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function randomId (): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The pointer an address names, in its one spelling: `0x` and 40 lower-case hexadecimal digits; undefined for any other name. */
function pointerOf (name: string): string | undefined {
  return parseEthUrl(`eth://${name}`)
}

const form = (name: string): string => `write eth:// and the file's pointer, 0x and 40 hexadecimal digits: eth://${name.slice(0, MAX_SHOWN_NAME)} is not one`

/** What a refusal of the library means to the load, in the words a page says. A node's bad answer is the node's fault; a file this build does not read is not. */
function problemOf (refusal: EthfsRefused, proven: boolean): Extract<MountAnswer, { problem: string }> {
  const said = (problem: 'not-found' | 'unavailable' | 'unsupported', detail: string): Extract<MountAnswer, { problem: string }> => ({ mountId: null, identity: null, problem, detail: clip(detail) })
  // A node that proves its answers cannot have altered them, so bytes that fail the file's own check mean the file is not stored the way EthFS writes one.
  if (proven && (refusal.reason === 'mismatch' || refusal.reason === 'out-of-bounds')) return said('unsupported', `this EthFS file is not stored the way EthFS writes one: ${refusal.message}`)
  switch (refusal.reason) {
    case 'mismatch': case 'bad-answer': case 'out-of-bounds':
      return said('unavailable', `an Ethereum node sent bytes that are not the file's own (${refusal.message}), so none were used`)
    case 'not-found': case 'not-a-file':
      return said('not-found', 'no EthFS file is stored at that address')
    case 'unverifiable':
      return said('unavailable', `no Ethereum node that proves its answers confirmed it, and the file has a part no address commits to: ${refusal.message}`)
    default:
      return said('unsupported', `this build cannot read that EthFS file: ${refusal.message}`)
  }
}

export function createEthfsRow (options: RowOptions = {}): EthfsRow {
  const newMountId = options.newMountId ?? randomId
  const maxMounts = options.maxMounts ?? MAX_MOUNTS
  const keptBytes = options.keptBytes ?? KEPT_BYTES
  const limits = withLimits(options.limits)
  const mounts = new Map<string, Mounted>()
  let kept = 0

  const served = (scheme: unknown): void => {
    if (scheme !== ETHFS_SCHEME) throw refuse(`not a scheme of this protocol: ${String(scheme).slice(0, 40)}`)
  }

  const forget = (id: string): void => {
    const held = mounts.get(id)
    if (held === undefined) return
    kept -= held.file.length
    mounts.delete(id)
  }

  /** One read of the file through the nodes of the person's order, with `proof` asked of what they answer: the refusal or the file, and whether the refusal came from answers all proven. */
  async function readOnce (context: IntegrationCallContext, pointer: string, proof: 'with' | 'only'): Promise<Read | { readonly refusal: EthfsRefused, readonly proven: boolean }> {
    const reads = await ethereumReads(context.use, proof)
    const reading = new FileReading(ETHEREUM_SOURCE, context.progress, options.now, pointer, limits.maxChunkBytes + DATA_OFFSET)
    context.progress(proof === 'only' ? 'Asking the Ethereum nodes that prove their answers for the file' : `Asking ${reading.source} for the file`)
    try {
      const read = await readEthfsFile(reading.watching(reads.reader), { pointer }, { block: reads.block, signal: context.signal, limits, allowUnverifiable: true })
      if (!read.verified && !reads.proven()) throw new EthfsRefused('unverifiable', 'the File has a slice that takes part of a contract, which no pointer commits to')
      const file = fileOfStored(read.bytes, limits.maxDecodedBytes)
      // A slice of part of a contract is proven at this block only and may read otherwise later, so such a file is no content an address names.
      const version = read.verified ? {} : { version: await digestOf(file) }
      return { file, served: reading.finish(), ...version }
    } catch (error) {
      reading.abandon()
      if (error instanceof EthfsRefused) return { refusal: error, proven: reads.proven() }
      throw error
    }
  }

  /**
   * The file at `pointer`. Every chunk is held against the address that names it whatever node answered, so a node can withhold the file but cannot change it. An answer no node proved
   * that looks like a lie, or like nothing there, is read again from nodes that prove theirs, and only what they say ends the read.
   */
  async function fileOf (context: IntegrationCallContext, pointer: string): Promise<Read | Extract<MountAnswer, { problem: string }>> {
    const first = await readOnce(context, pointer, 'with')
    if ('file' in first) return first
    if (first.proven || !MAY_BE_A_NODE_LYING.has(first.refusal.reason)) return problemOf(first.refusal, first.proven)
    try {
      const again = await readOnce(context, pointer, 'only')
      return 'file' in again ? again : problemOf(again.refusal, true)
    } catch (error) {
      if (error instanceof EthereumUnavailable) return problemOf(first.refusal, false)
      throw error
    }
  }

  return {
    canonical: async (_context, scheme, name) => {
      served(scheme)
      const pointer = pointerOf(String(name))
      return pointer === undefined || String(name).length > 253 ? { name: null, refusal: clip(form(String(name))) } : { name: pointer, refusal: null }
    },

    mount: async (context, scheme, name, _partition): Promise<MountAnswer> => {
      served(scheme)
      const pointer = pointerOf(String(name))
      if (pointer === undefined) return { mountId: null, identity: null, problem: 'refused', detail: clip(form(String(name))) }
      // One file, one origin: a pointer reached through a second spelling would be a second origin with its own grants.
      if (pointer !== name) return { mountId: null, identity: null, problem: 'refused', detail: clip(`eth://${String(name).slice(0, MAX_SHOWN_NAME)} is not in canonical form (${pointer})`) }
      const found = await fileOf(context, pointer)
      if (!('file' in found)) return found
      const mountId = newMountId()
      mounts.set(mountId, { file: found.file, contentType: contentTypeOfFile(found.file), served: found.served })
      kept += found.file.length
      for (const oldest of mounts.keys()) {
        if (mounts.size <= maxMounts && kept <= keptBytes) break
        if (oldest !== mountId) forget(oldest)
      }
      if (found.version !== undefined) return { mountId, identity: null, version: found.version, problem: null, detail: null }
      return { mountId, identity: `${ETHFS_RECORD}:${pointer.slice(2)}`, problem: null, detail: null }
    },

    read: async (context, mountId, path, _query, offset, length) => {
      const held = typeof mountId === 'string' ? mounts.get(mountId) : undefined
      if (held === undefined || typeof mountId !== 'string') throw refuse('not a mount of this protocol')
      mounts.delete(mountId)
      mounts.set(mountId, held)
      const segments = pathSegments(String(path))
      if (segments === undefined || segments.length > 0) {
        const body = new TextEncoder().encode(`${String(path).slice(0, 80)} is not in this site: an EthFS address is one file`)
        return { status: 404, headers: [{ name: 'content-type', value: 'text/plain; charset=utf-8' }], size: body.length, bytes: body, end: true }
      }
      const start = Number(offset)
      const end = Math.min(held.file.length, start + Number(length))
      // The file was read and checked when it was mounted, so the page's read says that count, once.
      if (start === 0) context.progress(servedLine(held.served), 1)
      return {
        status: 200,
        headers: held.contentType === undefined ? [] : [{ name: 'content-type', value: held.contentType }],
        size: held.file.length,
        bytes: held.file.subarray(Math.min(start, held.file.length), end),
        end: end >= held.file.length
      }
    }
  }
}
