// The swaps the browser made with a Lightning service, kept in `<userData>/payments/boltz-swaps.json` before any coins are locked to them,
// and the next unused index of the refund keys. A swap's refund is built from its record alone, so a record is written whole and
// atomically (`writeFileAtomic`) before `save` returns, and a refund index is written before `takeIndex` returns, so a restart can never
// hand a key out twice. The file is untrusted input: every field is checked against the shape this version writes, a record that does not
// fit stays in the file as the file has it, through every save, with the keys it does not know and the file's own, and is never acted on. A
// file of a version or a shape this one does not read is copied beside itself and left where it is: the store is blocked, answering on the side of
// doubt, until the person sets it aside or it is mended. Bytes that are no JSON at all are copied, the copy read back, and the store goes on with none.
// Version 1 is read too: its swaps have no refund address and refund to the
// address that funded their lockup; the file is written as version 2. A record takes the address its refund pays once, when the refund falls
// due, and the file is written before the refund is signed.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { BoltzNetwork, BoltzSwapRecord, SwapStore } from '../../payments/facilitators/boltz.js'
import { refundAddressFits } from '../../payments/facilitators/boltz-record.js'
import { composeKept, keepsName, NO_KEPT, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape, Written } from '../integrations/kept-list.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { asideCopiesOf, copyVerified, findFile, isJson, keptWords, legacyItems, moveAsideKeeping, putBackWords, repeatsMember, sameJson } from './kept-file.js'
import type { SetAsideResult, StoreProblem } from './kept-file.js'
import { copyBeside } from '../integrations/stored-file.js'
import { readSkipped, swapsCopyUnreadableWords, writeSkipped } from './swap-unread-copies.js'

export const SWAP_FILE = 'boltz-swaps.json'
/** The version of the file this build writes; version 1, which had no refund address in a record, is read as well. */
export const SWAP_FILE_VERSION = 2
export const SWAP_ASIDE_PREFIX = `${SWAP_FILE}.unreadable-`
/** Swaps made at once that are kept to be refunded; the records this version cannot read are not counted. A refundable swap is never dropped to make room: only a settled one, oldest first. */
export const MAX_SWAPS = 256
export const MAX_FILE_BYTES = 2_097_152
/** The largest file that is read, or set aside, for the refund keys it used. */
const MAX_SALVAGE_BYTES = 33_554_432
const MAX_DEPTH = 12
/** How far past the highest refund index a file names the next one is put when the file's own counter cannot be read: an index skipped costs nothing, one handed out twice makes two refunds linkable. */
const INDEX_JUMP = 2 ** 20
/** The highest index a hardened-free child key takes. */
const MAX_INDEX = 0x7fffffff
/** The longest Account name a record keeps. */
const MAX_ACCOUNT_CHARS = 120

/** A swap record with the one field the store adds. */
export type KeptSwap = BoltzSwapRecord & { readonly settledAt?: number }

export interface BoltzSwapStore extends SwapStore {
  /** The swap that locks to `address`, or undefined. */
  find: (address: string) => KeptSwap | undefined
  /** The next unused refund index; the index after it is on disk when this returns. Throws when it could not be written. */
  takeIndex: () => number
  /** Why the file is left as it is, when it cannot be used: no swap is known then, and nothing is written over the file. It is read again from time to time, and this is undefined once it can be. */
  blocked: () => string | undefined
  /** Whether the file is blocked because it is a file this version does not read, which the person may set aside: a file that could not be read at all cannot be moved by the store. */
  canSetAside: () => boolean
  /** The person's choice to move a file this version does not read aside, keeping it under a name of its own, and go on with none. The swaps in it are not followed or refunded by this version. */
  setAside: () => SetAsideResult
  /** How many records of the file are kept as it has them because this version does not read them: none is found, refunded or counted. */
  kept: () => number
  /** The names, in the folder of the file, of the copies of it kept beside it because it could not be read as a whole, read from the folder when asked: a swap that was only in one is found by no refund of this version. */
  aside: () => readonly string[]
  /** Marks swap `id` as over (paid, or refunded), so its record may be dropped when the file is full. */
  settle: (id: string) => void
  /**
   * Keeps the address swap `id`'s refund pays and its path, once. It is on disk when this returns, and throws, leaving the record as it was, when the swap is not
   * kept, already holds an address, the pair does not fit the swap's network, or the file could not be written.
   */
  update: (id: string, change: RefundAddressChange) => void
}

/** The only change a kept swap takes: the address its refund pays, with the path the wallet derives it at. */
export interface RefundAddressChange {
  readonly refundAddress: string
  readonly refundAddressPath: string
}

/** A problem the store notes for a report. */
export type SwapStoreProblem = StoreProblem

export interface SwapStoreOptions {
  /** `<userData>/payments`. Left out, nothing is read or written. */
  readonly dir?: string
  readonly now: () => number
  readonly log?: (message: string) => void
  /** Told when the file could be neither read nor set aside, and again each time something is refused for it. */
  readonly noteProblem?: (problem: SwapStoreProblem) => void
  /** How long a file that could not be read waits before it is read again, in milliseconds; `SWAP_READ_AGAIN_MS` when left out. */
  readonly readAgainMs?: number
}

/** The words of a report when the swaps file has grown to the size it is read at and a write would pass it. */
export const SWAPS_FULL_WORDS = 'Orivon\'s file of Lightning swaps is as large as it is read at, so it starts no swap until some of what it holds can be taken out.'
/** The words of a report when the swaps file was bytes that are no JSON: a copy was kept and the store went on with none. */
export const SWAPS_ASIDE_WORDS = 'Orivon\'s file of Lightning swaps is not a file it can read at all, so it kept a copy of it beside it and went on with none. A swap that was only in it is not refunded by this version. The copy is not read by any version: it can be mended by hand.'
/** The words of a report when copies of the swaps file are kept beside it. */
export const swapsAsideCopiesWords = (count: number): string => `Orivon keeps ${String(count)} ${count === 1 ? 'copy' : 'copies'} of its file of Lightning swaps that it did not read as a whole. A swap that was only in ${count === 1 ? 'it' : 'one'} is not refunded by this version. No version reads ${count === 1 ? 'it' : 'them'} where ${count === 1 ? 'it is' : 'they are'}: to use ${count === 1 ? 'it' : 'one'} again, ${putBackWords('boltz-swaps.json', 'the swaps made since', { listed: true })}.`
/** The words of a report when the swaps file is left as it is. */
export const SWAPS_BLOCKED_WORDS = 'Orivon cannot use its file of Lightning swaps (it is a file this version does not read, or could not be read), so it writes nothing over it; Lightning payments wait and a swap is neither followed nor refunded until it can. A newer version may read it; the Payments list can set it aside.'
/** How long a file that could not be read waits before it is read again. */
export const SWAP_READ_AGAIN_MS = 60_000

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const natural = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
const hexOf = (value: unknown, bytes: number): value is string => typeof value === 'string' && new RegExp(`^[0-9a-f]{${String(bytes * 2)}}$`).test(value)
const leafOf = (value: unknown): value is string => typeof value === 'string' && value.length <= 400 && /^(?:[0-9a-f]{2})+$/.test(value)

const ID = /^[A-Za-z0-9]{6,32}$/
const INVOICE = /^ln[a-z0-9]{1,4090}$/
const KEY = /^0[23][0-9a-f]{64}$/
const ADDRESS = /^[a-z0-9]{14,90}$/
const PATH = /^m(?:\/\d{1,10}'?){1,8}$/

/** One record, checked field by field; a field this version does not know is dropped. */
export function readSwap (value: unknown): KeptSwap | undefined {
  if (!isObject(value)) return undefined
  const { id, network, createdAt, invoice, paymentHash, invoiceSats, refundIndex, refundPublicKey, account, refundAddress, refundAddressPath, claimPublicKey, timeoutBlockHeight, expectedAmount, address, internalKey, merkleRoot, outputKey, claimLeaf, refundLeaf, settledAt } = value
  if (typeof id !== 'string' || !ID.test(id) || (network !== 'mainnet' && network !== 'regtest') || !natural(createdAt)) return undefined
  if (typeof invoice !== 'string' || !INVOICE.test(invoice) || !hexOf(paymentHash, 32) || !natural(invoiceSats) || invoiceSats < 1) return undefined
  if (!natural(refundIndex, MAX_INDEX) || typeof refundPublicKey !== 'string' || !KEY.test(refundPublicKey) || typeof claimPublicKey !== 'string' || !KEY.test(claimPublicKey)) return undefined
  if (!natural(timeoutBlockHeight, 2_000_000_000) || timeoutBlockHeight < 1 || !natural(expectedAmount) || expectedAmount < 1) return undefined
  if (typeof address !== 'string' || !ADDRESS.test(address) || !hexOf(internalKey, 32) || !hexOf(merkleRoot, 32) || !hexOf(outputKey, 32) || !leafOf(claimLeaf) || !leafOf(refundLeaf)) return undefined
  if (settledAt !== undefined && !natural(settledAt)) return undefined
  // The refund address and its path come together or not at all, and fit the swap's network: a record that disagrees is never acted on.
  if ((refundAddress === undefined) !== (refundAddressPath === undefined)) return undefined
  if (refundAddress !== undefined && (typeof refundAddress !== 'string' || typeof refundAddressPath !== 'string' || !ADDRESS.test(refundAddress) || !PATH.test(refundAddressPath) || !refundAddressFits(refundAddress, refundAddressPath, network as BoltzNetwork))) return undefined
  // The name only words a line for the person, and an empty one says nothing. One that is not a text of the length this version writes is a record of another
  // build: it is kept as the file has it, since a save would drop the name.
  if (account !== undefined && (typeof account !== 'string' || account.length > MAX_ACCOUNT_CHARS)) return undefined
  const named = typeof account === 'string' && account !== '' ? account : undefined
  return { id, network: network as BoltzNetwork, createdAt, invoice, paymentHash, invoiceSats, refundIndex, refundPublicKey, ...(named === undefined ? {} : { account: named }), ...(typeof refundAddress === 'string' && typeof refundAddressPath === 'string' ? { refundAddress, refundAddressPath } : {}), claimPublicKey, timeoutBlockHeight, expectedAmount, address, internalKey, merkleRoot, outputKey, claimLeaf, refundLeaf, ...(settledAt === undefined ? {} : { settledAt }) }
}

/** `name` cut to the longest this version reads, between characters; undefined when nothing is left. */
function cutName (name: string): string | undefined {
  let cut = ''
  for (const character of name) {
    if (cut.length + character.length > MAX_ACCOUNT_CHARS) break
    cut += character
  }
  return cut === '' ? undefined : cut
}

/**
 * The record as it is written, or undefined when this version would not read it back. An Account name past what is read is cut, since it only words a line for the
 * person; any other field that fails the reading is a record that no refund could be built from at the next start, so it is not made.
 */
function writableSwap (record: KeptSwap): KeptSwap | undefined {
  const { account, ...rest } = record
  const name = account === undefined ? undefined : cutName(account)
  const next: KeptSwap = name === undefined ? rest : { ...rest, account: name }
  const written: unknown = JSON.parse(JSON.stringify(next))
  const back = readSwap(written)
  return back !== undefined && sameJson(JSON.parse(JSON.stringify(back)), written) ? next : undefined
}

interface Loaded {
  readonly swaps: readonly KeptSwap[]
  readonly nextIndex: number
  readonly layout: KeptLayout
  readonly whole: boolean
}

const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'nextIndex', 'swaps'])
/** The keys of a record this version writes. */
const SWAP_KEYS: ReadonlySet<string> = new Set(['id', 'network', 'createdAt', 'invoice', 'paymentHash', 'invoiceSats', 'refundIndex', 'refundPublicKey', 'account', 'refundAddress', 'refundAddressPath', 'claimPublicKey', 'timeoutBlockHeight', 'expectedAmount', 'address', 'internalKey', 'merkleRoot', 'outputKey', 'claimLeaf', 'refundLeaf', 'settledAt'])

/** How a list of swaps is read and written. A swap is one record by its id and by the address it locks to: a second that repeats either is kept, never read. */
function swapShape (): KeptShape<KeptSwap> {
  const addresses = new Set<string>()
  return {
    read: (value) => {
      const swap = readSwap(value)
      if (swap === undefined || addresses.has(swap.address)) return undefined
      addresses.add(swap.address)
      return swap
    },
    keyOf: (swap) => swap.id,
    nameOf: (value) => isObject(value) && typeof value['id'] === 'string' ? value['id'] : undefined,
    known: SWAP_KEYS,
    // What a record keeps from one write to the next: a settlement or a refund address changes the record, never its identity.
    fingerprintOf: (swap) => `${swap.id}\n${swap.address}\n${swap.paymentHash}`,
    write: (swap) => JSON.stringify(swap)
  }
}

/** The first refund index above every one `value` names, at any depth: a record of a newer build may hold its key in a member of its own. */
function indexAbove (value: unknown, depth = 0): number {
  if (depth > MAX_DEPTH) return 0
  if (Array.isArray(value)) return (value as unknown[]).reduce<number>((high, each) => Math.max(high, indexAbove(each, depth + 1)), 0)
  if (!isObject(value)) return 0
  return Object.entries(value).reduce((high, [key, each]) => Math.max(high, key === 'refundIndex' && natural(each, MAX_INDEX) ? each + 1 : indexAbove(each, depth + 1)), 0)
}

/**
 * The first refund index a file that cannot be used names that is above its counter and every `refundIndex` in it: read from the members when it is JSON, else from
 * the text itself. When no counter can be read as a number the records' own forms cannot be trusted either (a quoted, hex or exponent index), so the index jumps well
 * past anything found: one skipped costs nothing, one handed out twice makes two refunds linkable.
 */
function usedIndexes (text: string): number {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { parsed = undefined }
  const counter = isObject(parsed) && natural(parsed['nextIndex'], MAX_INDEX + 1) ? parsed['nextIndex'] : undefined
  const found = parsed !== undefined
    ? indexAbove(parsed)
    : [...text.matchAll(/"refundIndex"\s*:\s*(\d{1,10})/g)].reduce((high, [, digits]) => Number(digits) > MAX_INDEX ? high : Math.max(high, Number(digits) + 1), 0)
  return counter === undefined ? Math.min(MAX_INDEX + 1, found + INDEX_JUMP) : Math.max(counter, found)
}

/** The first refund index no record of the list names, read or not: a key a record this version cannot read used is spent too. */
const spentBy = (items: readonly Written[]): number => items.reduce((high, { value }) => Math.max(high, indexAbove(value)), 0)

function readFile (text: string): Loaded {
  const bad: Loaded = { swaps: [], nextIndex: usedIndexes(text), layout: NO_KEPT, whole: true }
  if (text.length > MAX_FILE_BYTES) return bad
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return bad }
  if (!isObject(parsed) || (parsed['version'] !== 1 && parsed['version'] !== SWAP_FILE_VERSION) || !natural(parsed['nextIndex'], MAX_INDEX + 1) || !Array.isArray(parsed['swaps'])) return bad
  // A member written twice reads as its last: the earlier list would be gone at the next save, so the file is kept as a copy instead.
  if (repeatsMember(text)) return bad
  // The records an earlier version kept as text join the list they stood beside, so a record is read, or kept, whichever list held it.
  const older = Array.isArray(parsed['unreadable'])
  const items = [...writtenList(parsed['swaps'], text, 'swaps'), ...legacyItems(parsed['unreadable'])]
  const { records, layout } = scanKept(swapShape(), items, unknownMembers(undefined, text, older ? new Set([...FILE_KEYS, 'unreadable']) : FILE_KEYS))
  // An index a record uses is spent, whatever the counter says.
  return { swaps: records, nextIndex: Math.max(parsed['nextIndex'] as number, spentBy(items)), layout, whole: false }
}

/** Whether a kept item is the record of `swap` written again: the same address and the same payment hash, which no other lockup shares. */
function repeatsSwap (text: string, swap: KeptSwap): boolean {
  try {
    const value = JSON.parse(text) as unknown
    return isObject(value) && value['address'] === swap.address && value['paymentHash'] === swap.paymentHash
  } catch {
    return false
  }
}

export function openSwapStore (options: SwapStoreOptions): BoltzSwapStore {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const { dir } = options
  const readAgainMs = options.readAgainMs ?? SWAP_READ_AGAIN_MS
  let swaps: KeptSwap[] = []
  let nextIndex = 0
  // The records of the file this version does not read, where they stand among the ones it does, and the keys of the file and of its records it does not know.
  let layout: KeptLayout = NO_KEPT
  // Set when a file is there that this version cannot use: the store does not know what it holds, and a write would replace it. `foreign` is a file the person may set aside.
  let blocked: { readonly why: string, readonly code: string, readonly foreign: boolean } | undefined
  let triedAt = options.now()
  /** Whether a file that could not be read at all stood where the swaps file is: its refund indexes were never seen, so if it goes the counter jumps. */
  let unseen = false
  /** Whether a report was told of a copy already, so that one made now is not told twice. */
  let reported = false
  /** The copies of the file that could not be read when last tried, the ones the counter already went past what they may name (in this run, or in an earlier one that kept their names), and whether those names are still to be kept. */
  const unreadCopies = new Set<string>()
  const wentPast = new Set<string>()
  let namesOwed = false

  const copies = (): string[] => asideCopiesOf(dir, SWAP_ASIDE_PREFIX)

  const note = (): void => {
    if (blocked !== undefined) options.noteProblem?.({ summary: SWAPS_BLOCKED_WORDS, code: blocked.code, detail: blocked.why })
  }

  /** Said once for as long as the state stays the same: a read that fails again each wait adds no line. */
  const block = (why: string, code: string, foreign: boolean): void => {
    const same = blocked?.code === code && blocked.why === why
    blocked = { why, code, foreign }
    if (same) return
    log(`[payments] ${why}`)
    note()
  }

  /** Says in the log and to a report how many records are kept as the file has them: a count and fixed words, never a record. */
  const noteKept = (): void => {
    const count = layout.kept.length
    if (count === 0) return
    log(`[payments] ${String(count)} records of the swaps file cannot be read by this version and are kept as the file has them`)
    options.noteProblem?.({ summary: keptWords('Orivon\'s file of Lightning swaps', count), code: 'kept-records', detail: SWAP_FILE })
  }

  /** Reads the file and takes up what it holds; leaves `blocked` set, and the store as it was, when it cannot be used. */
  function load (): void {
    if (dir === undefined) return
    const path = join(dir, SWAP_FILE)
    const found = findFile(path, MAX_SALVAGE_BYTES, 'the swaps file')
    if (found.kind === 'unusable') {
      unseen = true
      block(`${found.why}, so it is left as it is`, found.code === 'too-large' ? 'swaps-too-large' : 'swaps-unreadable', false)
      return
    }
    if (found.kind === 'text') {
      const loaded = readFile(found.text)
      // Whatever the file is, the indexes it names are spent: the counter takes them now, so a file that goes away later leaves it right.
      nextIndex = Math.max(loaded.nextIndex, nextIndex)
      unseen = false
      if (loaded.whole && !isJson(found.text)) {
        // Bytes that are no JSON at all: a copy, read back, and the store goes on with none. The counter never goes back, and jumps when it cannot be read.
        try {
          const copy = copyVerified(path, SWAP_ASIDE_PREFIX, options.now())
          log(`[payments] the swaps file is not JSON, and a copy of it is kept as ${copy}`)
          options.noteProblem?.({ summary: SWAPS_ASIDE_WORDS, code: 'swaps-set-aside', detail: copy })
          reported = true
        } catch (error) {
          block(`the swaps file is not JSON and no copy of it could be kept: ${(error as Error).message}`, 'swaps-not-copied', false)
          return
        }
      } else if (loaded.whole) {
        // A version or a shape this one does not read, a file past the size it reads, or a member written twice: a newer version may read it, so it stays where it is.
        try { copyBeside(path, SWAP_ASIDE_PREFIX, String(options.now())) } catch (error) { log(`[payments] no copy of the swaps file could be kept: ${(error as Error).message}`) }
        block('the swaps file is not one this version reads, so it is left as it is', 'swaps-foreign', true)
        return
      } else {
        swaps = [...loaded.swaps]
        layout = loaded.layout
        noteKept()
      }
    }
    const gone = found.kind === 'absent' && blocked !== undefined
    if (blocked !== undefined) log('[payments] the swaps file can be read again')
    blocked = undefined
    if (gone) afterFileGone()
  }

  /** A file that blocked the store is not there any more: a file never read may have named any index, so the counter jumps, and it is written now so a start before the next swap keeps it. */
  function afterFileGone (): void {
    if (unseen) nextIndex = Math.min(MAX_INDEX + 1, nextIndex + INDEX_JUMP)
    unseen = false
    keepCounter()
  }

  /** Writes the file with the counter as it is and the swaps held, so the counter does not depend on a swap being made; a disk that refuses leaves it in memory, where the next write tries again. */
  function keepCounter (): void {
    try {
      commit(swaps, layout)
    } catch (error) {
      log(`[payments] the refund index counter could not be saved: ${(error as Error).message}`)
    }
  }

  /**
   * The copies of the file kept beside it name refund indexes the file may no longer hold (it was deleted or renamed while Orivon was closed, or a copy was put back under its
   * name), so the counter goes past every one, and is written when that moved it. A copy past what is read, or half written, is passed over: it was not made by this store. A copy
   * that could not be read (a lock held by a scan or a sync client) is remembered, tried again before an index is handed out, and counts as a file never seen until it reads
   * (also if it is gone by then: only a copy read as text is let go).
   */
  function takeIndexesOfCopies (names: readonly string[]): void {
    if (dir === undefined) return
    const before = nextIndex
    for (const copy of names) {
      const found = findFile(join(dir, copy), MAX_SALVAGE_BYTES, 'a copy of the swaps file')
      if (found.kind === 'text') nextIndex = Math.max(nextIndex, usedIndexes(found.text))
      if (found.kind === 'unusable' && found.code === 'unreadable') unreadCopies.add(copy)
      else if (found.kind !== 'absent') unreadCopies.delete(copy)
    }
    if (nextIndex !== before && blocked === undefined) keepCounter()
  }

  /** A file that could not be used is read again, no sooner than the wait: a start-up lock (an antivirus scan, a sync client) passes, a mended file is read, and Lightning is usable without a restart. */
  function readAgain (): void {
    if (blocked === undefined) return
    const at = options.now()
    if (at - triedAt < readAgainMs) return
    triedAt = at
    load()
  }

  load()
  takeIndexesOfCopies(copies())
  if (dir !== undefined && unreadCopies.size > 0) {
    for (const name of readSkipped(dir)) if (unreadCopies.has(name)) wentPast.add(name)
    options.noteProblem?.({ summary: swapsCopyUnreadableWords(unreadCopies.size), code: 'swaps-copy-unreadable', detail: SWAP_FILE })
  }
  if (!reported && copies().length > 0) options.noteProblem?.({ summary: swapsAsideCopiesWords(copies().length), code: 'swaps-aside-copies', detail: SWAP_FILE })

  /**
   * Writes the file whole with `next` and the records it keeps, and only then takes them up; throws, taking up nothing, when the disk refuses, when the file there
   * could be neither read nor set aside, or when the file would pass the size it is read at, since the next start would set it aside whole.
   */
  function commit (next: readonly KeptSwap[], kept: KeptLayout): void {
    if (dir === undefined) {
      swaps = [...next]
      return
    }
    if (blocked !== undefined) {
      note()
      throw new Error(`${blocked.why}, so nothing is written over it`)
    }
    const composed = composeKept(swapShape(), next, kept)
    const top = kept.top === '' ? '' : `,${kept.top}`
    const text = `{"version":${String(SWAP_FILE_VERSION)},"nextIndex":${String(nextIndex)},"swaps":[${composed.parts.join(',')}]${top}}\n`
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) {
      options.noteProblem?.({ summary: SWAPS_FULL_WORDS, code: 'swaps-file-full', detail: `${String(Buffer.byteLength(text))} bytes` })
      throw new Error('the swaps file is full: it holds as much as it is read at, and nothing it keeps is dropped to make room')
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileAtomic(join(dir, SWAP_FILE), text, 0o600)
    swaps = [...next]
    layout = composed.layout
  }

  return {
    find: (address) => {
      readAgain()
      return swaps.find((swap) => swap.address === address)
    },
    blocked: () => {
      readAgain()
      return blocked?.why
    },
    kept: () => {
      readAgain()
      return layout.kept.length
    },
    aside: copies,
    canSetAside: () => {
      readAgain()
      return blocked?.foreign === true
    },
    setAside () {
      if (dir === undefined || blocked?.foreign !== true) return { ok: false, reason: 'not-blocked' }
      const path = join(dir, SWAP_FILE)
      const found = findFile(path, MAX_SALVAGE_BYTES, 'the swaps file')
      if (found.kind !== 'text') return { ok: false, reason: 'not-moved' }
      // The file was mended since: it is read as it now is, and nothing is moved.
      if (!readFile(found.text).whole) { load(); return { ok: false, reason: 'not-blocked' } }
      try {
        const copy = moveAsideKeeping(dir, SWAP_FILE, SWAP_ASIDE_PREFIX, copies(), options.now())
        // A key taken while the file was out of reach was never handed out, and is spent all the same; the counter never goes back, and jumps when the file's own cannot be read.
        nextIndex = Math.max(usedIndexes(found.text), nextIndex)
        swaps = []
        layout = NO_KEPT
        blocked = undefined
        keepCounter()
        log(`[payments] the swaps file was set aside by the person and is kept as ${copy}`)
        return { ok: true, copy }
      } catch (error) {
        log(`[payments] the swaps file could not be set aside: ${(error as Error).message}`)
        return { ok: false, reason: 'not-moved' }
      }
    },
    takeIndex () {
      readAgain()
      if (unreadCopies.size > 0) {
        takeIndexesOfCopies([...unreadCopies])
        const owing = [...unreadCopies].filter((name) => !wentPast.has(name))
        if (owing.length > 0) {
          for (const name of owing) wentPast.add(name)
          nextIndex = Math.min(MAX_INDEX + 1, nextIndex + INDEX_JUMP)
          namesOwed = true
        }
      }
      if (nextIndex > MAX_INDEX) throw new RangeError('the refund keys are used up')
      const index = nextIndex
      // The counter moves before the write is tried, so an index whose write failed is lost, never given out twice.
      nextIndex += 1
      commit(swaps, layout)
      // The names follow the counter that is now on disk: a jump whose names were not kept costs the jump again at the next start, and nothing worse.
      if (namesOwed && dir !== undefined) namesOwed = !writeSkipped(dir, [...wentPast].filter((name) => unreadCopies.has(name)), log)
      return index
    },
    save: async (made) => {
      readAgain()
      const record = writableSwap(made)
      if (record === undefined) throw new Error('the swap would not be read back by this version, so it is not made')
      if (swaps.some((swap) => swap.id === record.id || swap.address === record.address)) throw new Error('a swap with this id or address is already kept')
      if (keepsName(layout, record.id)) throw new Error('a record with this id is kept as the file has it, so no swap is made beside it')
      let next = [...swaps]
      let kept = layout
      if (next.length >= MAX_SWAPS) {
        const oldest = next.filter((swap) => swap.settledAt !== undefined).sort((a, b) => (a.settledAt ?? 0) - (b.settledAt ?? 0))[0]
        if (oldest === undefined) throw new Error('no room for another swap: every one kept can still be refunded')
        next = next.filter((swap) => swap !== oldest)
        // What the file holds of the swap that goes again, with its address and its payment hash, is gone with it: it would be read as the swap at the next start.
        // A record that repeats only its id is another lockup, and stays.
        kept = { ...layout, kept: layout.kept.filter((each) => !repeatsSwap(each.text, oldest)) }
      }
      commit([...next, record], kept)
    },
    update (id, change) {
      readAgain()
      const kept = swaps.find((swap) => swap.id === id)
      if (kept === undefined) throw new Error('the swap is not kept')
      if (kept.refundAddress !== undefined) throw new Error('the swap already holds the address its refund pays')
      if (!ADDRESS.test(change.refundAddress) || !PATH.test(change.refundAddressPath) || !refundAddressFits(change.refundAddress, change.refundAddressPath, kept.network)) throw new Error('the address does not fit the swap')
      commit(swaps.map((swap) => swap === kept ? { ...swap, ...change } : swap), layout)
    },
    settle (id) {
      readAgain()
      const kept = swaps.find((swap) => swap.id === id)
      if (kept === undefined || kept.settledAt !== undefined) return
      try {
        commit(swaps.map((swap) => swap === kept ? { ...swap, settledAt: options.now() } : swap), layout)
      } catch (error) {
        log(`[payments] the swaps file could not be saved: ${(error as Error).message}`)
      }
    }
  }
}
