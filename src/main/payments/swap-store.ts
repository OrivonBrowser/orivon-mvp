// The swaps the browser made with a Lightning service, kept in `<userData>/payments/boltz-swaps.json` before any coins are locked to them,
// and the next unused index of the refund keys. A swap's refund is built from its record alone, so a record is written whole and
// atomically (`writeFileAtomic`) before `save` returns, and a refund index is written before `takeIndex` returns, so a restart can never
// hand a key out twice. The file is untrusted input: every field is checked against the shape this version writes, a record that does not
// fit stays in the file as text and is never acted on, and a file that is not a version this one reads is set aside whole. Version 1 is read
// too: its swaps have no refund address and refund to the address that funded their lockup; the file is written as version 2. A record takes
// the address its refund pays once, when the refund falls due, and the file is written before the refund is signed.
import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { BoltzNetwork, BoltzSwapRecord, SwapStore } from '../../payments/facilitators/boltz.js'
import { refundAddressFits } from '../../payments/facilitators/boltz-record.js'

export const SWAP_FILE = 'boltz-swaps.json'
/** The version of the file this build writes; version 1, which had no refund address in a record, is read as well. */
export const SWAP_FILE_VERSION = 2
export const SWAP_ASIDE_PREFIX = `${SWAP_FILE}.unreadable-`
/** Records the file holds. A refundable swap is never dropped to make room: only a settled one, oldest first. */
export const MAX_SWAPS = 256
export const MAX_FILE_BYTES = 2_097_152
/** The largest file set aside that is still read for the keys it used. */
const MAX_SALVAGE_BYTES = 33_554_432
const MAX_UNREADABLE = 8
const MAX_RAW_ENTRY = 16_384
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
  /** Why the file is left as it is, when it could be neither read nor set aside: no swap is known then, and nothing is written over the file. It is read again from time to time, and this is undefined once it can be. */
  blocked: () => string | undefined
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

/** A problem the store notes for a report: fixed words that name no path, a code, and what else is known, which reaches the log only. */
export interface SwapStoreProblem {
  readonly summary: string
  readonly code: string
  readonly detail: string
}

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

/** The words of a report when the swaps file is left as it is. */
export const SWAPS_BLOCKED_WORDS = 'Orivon could not read or set aside its file of Lightning swaps, so it writes nothing over it; Lightning payments and refunds wait until it can.'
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
  // The name only words a line for the person: one that does not fit is dropped, and the swap stays readable, for its refund never depends on it.
  const named = typeof account === 'string' && account !== '' && account.length <= MAX_ACCOUNT_CHARS ? account : undefined
  return { id, network: network as BoltzNetwork, createdAt, invoice, paymentHash, invoiceSats, refundIndex, refundPublicKey, ...(named === undefined ? {} : { account: named }), ...(typeof refundAddress === 'string' && typeof refundAddressPath === 'string' ? { refundAddress, refundAddressPath } : {}), claimPublicKey, timeoutBlockHeight, expectedAmount, address, internalKey, merkleRoot, outputKey, claimLeaf, refundLeaf, ...(settledAt === undefined ? {} : { settledAt }) }
}

interface Loaded {
  readonly swaps: readonly KeptSwap[]
  readonly nextIndex: number
  readonly unreadable: readonly string[]
  readonly whole: boolean
}

/** The refund keys a file set aside has used: the counter and every index a record names, so the store that starts again never hands one out twice. */
function usedIndexes (text: string): number {
  if (text.length > MAX_SALVAGE_BYTES) return 0
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return 0 }
  if (!isObject(parsed)) return 0
  let high = natural(parsed['nextIndex'], MAX_INDEX + 1) ? parsed['nextIndex'] as number : 0
  const swaps = parsed['swaps']
  if (Array.isArray(swaps)) for (const entry of swaps) if (isObject(entry) && natural(entry['refundIndex'], MAX_INDEX)) high = Math.max(high, (entry['refundIndex'] as number) + 1)
  return high
}

function readFile (text: string): Loaded {
  const bad: Loaded = { swaps: [], nextIndex: usedIndexes(text), unreadable: [], whole: true }
  if (text.length > MAX_FILE_BYTES) return bad
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return bad }
  if (!isObject(parsed) || (parsed['version'] !== 1 && parsed['version'] !== SWAP_FILE_VERSION) || !natural(parsed['nextIndex'], MAX_INDEX + 1) || !Array.isArray(parsed['swaps'])) return bad
  const swaps: KeptSwap[] = []
  const unreadable: string[] = []
  const kept = parsed['unreadable']
  if (Array.isArray(kept)) for (const raw of kept) if (typeof raw === 'string' && unreadable.length < MAX_UNREADABLE) unreadable.push(raw.slice(0, MAX_RAW_ENTRY))
  for (const entry of parsed['swaps']) {
    const swap = readSwap(entry)
    if (swap !== undefined && swaps.length < MAX_SWAPS && !swaps.some((other) => other.id === swap.id || other.address === swap.address)) swaps.push(swap)
    else if (unreadable.length < MAX_UNREADABLE) unreadable.push(JSON.stringify(entry ?? null).slice(0, MAX_RAW_ENTRY))
  }
  // An index a record uses is spent, whatever the counter says.
  const used = swaps.reduce((high, swap) => Math.max(high, swap.refundIndex + 1), 0)
  return { swaps, nextIndex: Math.max(parsed['nextIndex'] as number, used), unreadable, whole: false }
}

export function openSwapStore (options: SwapStoreOptions): BoltzSwapStore {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const { dir } = options
  const readAgainMs = options.readAgainMs ?? SWAP_READ_AGAIN_MS
  let swaps: KeptSwap[] = []
  let nextIndex = 0
  let unreadable: readonly string[] = []
  // Set when a file is there that could be neither read nor set aside: the store does not know what it holds, and a write would replace it.
  let blocked: { readonly why: string, readonly code: string } | undefined
  let triedAt = options.now()

  const note = (): void => {
    if (blocked !== undefined) options.noteProblem?.({ summary: SWAPS_BLOCKED_WORDS, code: blocked.code, detail: blocked.why })
  }

  const block = (why: string, code: string): void => {
    blocked = { why, code }
    log(`[payments] ${why}`)
    note()
  }

  /** Reads the file and takes up what it holds; leaves `blocked` set, and the store as it was, when it can be neither read nor set aside. */
  function load (): void {
    if (dir === undefined) return
    const path = join(dir, SWAP_FILE)
    let text: string | undefined
    try {
      text = readFileSync(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        block(`the swaps file could not be read: ${(error as Error).message}`, 'swaps-unreadable')
        return
      }
    }
    if (text !== undefined) {
      const loaded = readFile(text)
      if (loaded.whole) {
        // A key handed out while the file was out of reach is spent too.
        nextIndex = Math.max(loaded.nextIndex, nextIndex)
        const aside = `${SWAP_ASIDE_PREFIX}${String(options.now())}`
        try {
          renameSync(path, join(dir, aside))
          log(`[payments] the swaps file was not one this version wrote, and was kept as ${aside}`)
        } catch (error) {
          block(`the swaps file could not be set aside: ${(error as Error).message}`, 'swaps-not-set-aside')
          return
        }
      } else {
        swaps = [...loaded.swaps]
        nextIndex = Math.max(loaded.nextIndex, nextIndex)
        unreadable = loaded.unreadable
      }
    }
    if (blocked !== undefined) log('[payments] the swaps file can be read again')
    blocked = undefined
  }

  /** A file that could not be read is read again, no sooner than the wait: a start-up lock (an antivirus scan, a sync client) passes, and Lightning is usable without a restart. */
  function readAgain (): void {
    if (blocked === undefined) return
    const at = options.now()
    if (at - triedAt < readAgainMs) return
    triedAt = at
    load()
  }

  load()

  /** Writes the file whole; throws when the disk refuses, or when the file there could be neither read nor set aside. */
  function write (): void {
    if (dir === undefined) return
    if (blocked !== undefined) {
      note()
      throw new Error(`${blocked.why}, so nothing is written over it`)
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileAtomic(join(dir, SWAP_FILE), `${JSON.stringify({ version: SWAP_FILE_VERSION, nextIndex, swaps, unreadable })}\n`, 0o600)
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
    takeIndex () {
      readAgain()
      if (nextIndex > MAX_INDEX) throw new RangeError('the refund keys are used up')
      const index = nextIndex
      // The counter moves before the write is tried, so an index whose write failed is lost, never given out twice.
      nextIndex += 1
      write()
      return index
    },
    save: async (record) => {
      readAgain()
      if (swaps.some((swap) => swap.id === record.id || swap.address === record.address)) throw new Error('a swap with this id or address is already kept')
      let next = [...swaps]
      if (next.length >= MAX_SWAPS) {
        const oldest = next.filter((swap) => swap.settledAt !== undefined).sort((a, b) => (a.settledAt ?? 0) - (b.settledAt ?? 0))[0]
        if (oldest === undefined) throw new Error('no room for another swap: every one kept can still be refunded')
        next = next.filter((swap) => swap !== oldest)
      }
      const before = swaps
      swaps = [...next, record]
      try {
        write()
      } catch (error) {
        swaps = before
        throw error
      }
    },
    update (id, change) {
      readAgain()
      const kept = swaps.find((swap) => swap.id === id)
      if (kept === undefined) throw new Error('the swap is not kept')
      if (kept.refundAddress !== undefined) throw new Error('the swap already holds the address its refund pays')
      if (!ADDRESS.test(change.refundAddress) || !PATH.test(change.refundAddressPath) || !refundAddressFits(change.refundAddress, change.refundAddressPath, kept.network)) throw new Error('the address does not fit the swap')
      const before = swaps
      swaps = swaps.map((swap) => swap === kept ? { ...swap, ...change } : swap)
      try {
        write()
      } catch (error) {
        swaps = before
        throw error
      }
    },
    settle (id) {
      readAgain()
      const kept = swaps.find((swap) => swap.id === id)
      if (kept === undefined || kept.settledAt !== undefined) return
      const before = swaps
      swaps = swaps.map((swap) => swap === kept ? { ...swap, settledAt: options.now() } : swap)
      try {
        write()
      } catch (error) {
        swaps = before
        log(`[payments] the swaps file could not be saved: ${(error as Error).message}`)
      }
    }
  }
}
