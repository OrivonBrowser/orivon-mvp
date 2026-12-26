// One row of a group that an installed name resolver answers: it asks that resolver through main, over the highest names code it provides, and reads what comes
// back as the records of a name or, from a `NAMES_0_3` resolver, as the addresses of a server. A resolver is third-party code: its records pass the parsers and
// the URL fence a name record passes, its count and sizes are bounded before any of them is read, and the source its records name is the name of its registry
// row, never a word of its reply. Whether the answer was proven is its word, believed when it says so with a block that is a whole number or none; the level
// shown beside what it served is what the person judges that word by.

import { hexToBytes } from 'viem'
import type { Hex } from 'viem'
import { MAX_TEXT_RECORD_LENGTH, readContenthash, readDefault, readText } from '../../standards/record-reading.js'
import { RECORD_KEYS } from '../resolution/record-keys.js'
import type { TextRecordType } from '../resolution/record-keys.js'
import { RECORD_TYPES, ResolutionError, integrationSourceName } from '../resolution/records.js'
import type { ContentPointer, NameRecord, Provenance } from '../resolution/records.js'
import { ADDRESS_NAMES_CODE, MAX_NAME_RECORDS, MAX_NAMES_CALL_MS, NAMES_CODE, NAMES_RESOLVE_FN } from './protocol.js'
import type { NameResolverEntry } from './protocol.js'
import { addressRecordsOf } from './address-records.js'
import type { AskRow, RowAnswer } from './name-chain.js'
import { NodeCallFailed } from './node-asker.js'
import { ResolverRetry } from './resolver-retry.js'
import type { NodeAsker } from './node-asker.js'
import type { TunnelRoute } from './protocol.js'
import { checkUrl } from './url-fence.js'

/** The id a record of an installed resolver is credited to; the resolver's own name is the row's. */
export const INSTALLED_RESOLVER_ID = 'name-resolver'

/** The pointer kinds a resolver's default may name: content, a key or a DNS name, and a contract that serves a site through web3://. A link, a web server and a DDOC bundle are no default, and a codec this build cannot read is none. */
const OWNER_POINTER_KINDS: ReadonlySet<ContentPointer['kind']> = new Set(['content', 'key', 'dnslink', 'web3'])

/** The type a resolver gives a record whose value is a contenthash (`NAMES_0_1`'s `contentHash`), and the form it writes it in: `0x` and whole bytes in hexadecimal, as the chain stores it. */
const CONTENT_HASH_TYPE = 'contentHash'
const CONTENT_HASH_HEX = /^0x(?:[0-9a-fA-F]{2})+$/

const HOST_NAME = /^[a-z0-9.-]{1,253}$/

/** What a reply says of its own proof: unproven unless it says `proven`, and unproven whatever it says when the block it names is not a safe whole number. */
function proofOf (reply: Record<string, unknown>): { readonly proven: boolean, readonly block?: number } {
  const given = reply['provenance']
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return { proven: false }
  const { proven, block } = given as Record<string, unknown>
  if (block === undefined) return { proven: proven === true }
  if (typeof block !== 'number' || !Number.isSafeInteger(block) || block < 0) return { proven: false }
  return { proven: proven === true, block }
}

export interface RowAskerOptions {
  readonly asker: Pick<NodeAsker, 'ask'>
  /**
   * The tunnel whose profile the website lives in, when the host serves one. A row that opens a connection of its own reaches the network by a route that is not the tunnel's, so it is not asked;
   * any other row is, and main serves it and the calls it makes as it serves that website.
   */
  readonly tunnel: TunnelRoute | undefined
  /** A record naming a server on this computer is honoured: a test build only. */
  readonly allowLoopback: boolean
  /** What a name is allowed in all. */
  readonly budgetMs: () => number
  /** Where a word to the person who reads the log goes. */
  readonly log: (message: string) => void
}

const unusable = (entry: NameResolverEntry): ResolutionError => new ResolutionError('unavailable', `your name resolver, ${entry.name}, answered something Orivon cannot use`)

/** A value a resolver gave as a record's type and text. */
function textOf (value: unknown): { readonly type: string, readonly value: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { type, value: text } = value as Record<string, unknown>
  return typeof type === 'string' && typeof text === 'string' && text.length <= MAX_TEXT_RECORD_LENGTH ? { type, value: text } : undefined
}

function ownerDefaultOf (value: unknown, provenance: Provenance): NameRecord | undefined {
  const given = textOf(value)
  if (given === undefined) return undefined
  const pointer = readDefault(given.type, given.value)
  return pointer !== undefined && OWNER_POINTER_KINDS.has(pointer.kind) ? { type: 'contenthash', pointer, provenance } : undefined
}

/**
 * The Site Owner Default a `contentHash` record holds: its bytes are decoded as a contenthash is, and kept only when they name what a default may.
 * A value that is not hexadecimal bytes (an address text, say), an empty one and a codec this build does not read give none.
 */
function contentHashOf (value: string, provenance: Provenance): NameRecord | undefined {
  if (!CONTENT_HASH_HEX.test(value)) return undefined
  const pointer = readContenthash(hexToBytes(value as Hex))
  return pointer !== undefined && OWNER_POINTER_KINDS.has(pointer.kind) ? { type: 'contenthash', pointer, provenance } : undefined
}

/** The fence a record's URL passes before it is believed, without a name lookup: the host dials it again under the full fence when a row loads from it. */
async function fenced (pointer: ContentPointer, allowLoopback: boolean): Promise<boolean> {
  if (pointer.kind !== 'url') return true
  if (pointer.scheme !== 'https' && pointer.scheme !== 'http') return false
  const policy = { scheme: pointer.scheme, ports: [pointer.scheme === 'https' ? '443' : '80'], ...(allowLoopback && { allowLoopback: true }) } as const
  return (await checkUrl(pointer.url, { resolveHost: async () => [], farEnd: true, frontCarries: () => true }, policy)).ok
}

/**
 * The records of a reply: the default, then up to `MAX_NAME_RECORDS` others. Anything that is not a record of a type the records standard has a key for (or a
 * `contentHash`), that its parser refuses, or whose server the fence refuses, is dropped on its own. A `contentHash` record is a default of the
 * name like `ownerDefault`: it follows it, and several are tried in the order the resolver gave them. `provedBy` is what main said of the providers the resolver's own
 * reads went through, put on each record as it is: it is main's word and the reply has none.
 */
export async function recordsOfReply (reply: unknown, entry: NameResolverEntry, allowLoopback: boolean, provedBy: readonly string[] = []): Promise<NameRecord[]> {
  if (typeof reply !== 'object' || reply === null || Array.isArray(reply)) throw unusable(entry)
  const { ownerDefault, records } = reply as Record<string, unknown>
  if (!Array.isArray(records)) throw unusable(entry)
  const provenance: Provenance = { via: 'integration', provider: integrationSourceName(entry.name), ...proofOf(reply as Record<string, unknown>), ...(provedBy.length === 0 ? {} : { provedBy }) }
  const found: NameRecord[] = []
  const owner = ownerDefault === null || ownerDefault === undefined ? undefined : ownerDefaultOf(ownerDefault, provenance)
  if (owner !== undefined) found.push(owner)
  // Counted before any is read: a reply of thousands costs the same as one of sixteen.
  for (const item of (records as readonly unknown[]).slice(0, MAX_NAME_RECORDS)) {
    const given = textOf(item)
    if (given?.type === CONTENT_HASH_TYPE) {
      const hashed = contentHashOf(given.value, provenance)
      if (hashed !== undefined) found.push(hashed)
      continue
    }
    if (given === undefined || !(RECORD_TYPES as readonly string[]).includes(given.type) || !Object.hasOwn(RECORD_KEYS, given.type) || given.type === 'link') continue
    const type = given.type as TextRecordType
    const pointer = readText(type, given.value)
    if (pointer === undefined || !(await fenced(pointer, allowLoopback))) continue
    found.push({ type, key: RECORD_KEYS[type], pointer, provenance })
  }
  return found
}

/** How soon a page may ask again after a resolver ran out of time: what it was doing, such as a light client's first sync, goes on behind the call, and the new call waits for it. */
const TIMED_OUT_RETRY_MS = 3_000

/** The failures of a call that pass by themselves: the resolver could not answer, its page had gone, or it had no room. */
const PASSING = new Set<NodeCallFailed['code']>(['unavailable', 'closed', 'limit'])

function failureWords (entry: NameResolverEntry, error: unknown, retryInMs: () => number): ResolutionError {
  if (error instanceof ResolutionError) return error
  if (error instanceof NodeCallFailed && error.code === 'timeout') return new ResolutionError('unavailable', `your name resolver, ${entry.name}, did not answer in time`, false, undefined, TIMED_OUT_RETRY_MS)
  if (error instanceof NodeCallFailed) return new ResolutionError('unavailable', `your name resolver, ${entry.name}, could not answer`, false, undefined, PASSING.has(error.code) ? retryInMs() : undefined)
  return new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
}

/** The sentence for a row of a group that a tunnel's profile cannot ask: a row that opens a connection of its own, for `.sol` names or for the names no group covers. */
const tunnelWords = (namespace: string): string => `${namespace === '*' ? 'These names' : `${namespace} names`} do not open through a tunnel yet`

/**
 * The records of a reply, or its addresses. Content wins: a reply with both is a name's content, and its addresses are left out. Addresses count only
 * from a row asked over `NAMES_0_3`, which is the one standard that lets a resolver say them. A reply that held something and kept none (a URL the fence
 * refused, a type nobody has, an address from a row that may not say one) is a resolver answering what Orivon cannot use: a failure, never a "nothing" the
 * name goes on from.
 */
async function answerOfReply (reply: unknown, entry: NameResolverEntry, allowLoopback: boolean, mixed: () => void, provedBy: readonly string[]): Promise<RowAnswer> {
  const records = await recordsOfReply(reply, entry, allowLoopback, provedBy)
  const { ownerDefault, records: given } = reply as { readonly ownerDefault?: unknown, readonly records: readonly unknown[] }
  const addresses = entry.code === ADDRESS_NAMES_CODE ? addressRecordsOf(given).map((record) => record.address) : []
  if (records.length > 0) {
    if (addresses.length > 0) mixed()
    return { kind: 'records', records, answeredBy: INSTALLED_RESOLVER_ID }
  }
  if (addresses.length > 0) return { kind: 'addresses', addresses, answeredBy: INSTALLED_RESOLVER_ID, ...(provedBy.length === 0 ? {} : { provedBy }) }
  if ((ownerDefault !== null && ownerDefault !== undefined) || given.length > 0) throw unusable(entry)
  return { kind: 'nothing' }
}

/** The asker of the rows that installed resolvers answer: `ask(entry)` is how the chain asks that row for a name, once. */
export function createRowAsker (options: RowAskerOptions): (entry: NameResolverEntry) => AskRow {
  const told = new Set<string>()
  const retry = new ResolverRetry()
  return (entry) => async (host, signal, report, asked) => {
    // A row main could not map to a provider that answers a names code is still a row of the group: it fails, and the chain ends there.
    if (entry.unaskable === true) throw new ResolutionError('unavailable', `your name resolver, ${entry.name}, is one this browser cannot ask`)
    // A host outside the names standard's characters (an underscore) is nothing to this row: the next one, the engine among them, may open it.
    if (!HOST_NAME.test(host)) return { kind: 'nothing' }
    if (options.tunnel !== undefined && entry.reaches) throw new ResolutionError('unavailable', tunnelWords(entry.namespace))
    signal.throwIfAborted()
    try {
      const deadlineMs = Math.min(MAX_NAMES_CALL_MS, options.budgetMs())
      let readThrough: readonly string[] = []
      const proof = (said: { readonly provedBy?: readonly string[] }): void => { readThrough = said.provedBy ?? [] }
      const reply = await options.asker.ask({ code: entry.code ?? NAMES_CODE, fn: NAMES_RESOLVE_FN, args: [host], provider: entry.handle, onBehalfOf: `load of ${host}`, deadlineMs, ...(options.tunnel === undefined ? {} : { route: options.tunnel }), ...(asked?.lane === undefined ? {} : { lane: asked.lane }), ...(report === undefined ? {} : { report }), proof }, signal)
      retry.answered(host)
      return await answerOfReply(reply, entry, options.allowLoopback, () => {
        if (told.has(entry.handle)) return
        told.add(entry.handle)
        options.log(`[verifier] ${entry.name} answered a name with content and with addresses; the content is used and the addresses are left out`)
      }, readThrough)
    } catch (error) {
      if (signal.aborted) throw error
      throw failureWords(entry, error, () => retry.failed(host))
    }
  }
}
