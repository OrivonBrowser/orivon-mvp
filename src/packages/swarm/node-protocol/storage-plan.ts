// What a person reads of the storage on a Swarm node, as plain values and words: what a batch of a depth holds, what the node's list of batches says, and the
// fixed state a batch is in. Pure: the node's JSON in, values and words out.
import { POSTAGE_BUCKET_DEPTH } from './postage.js'

export const CHUNK_BYTES = 4096
/** A batch's depth must exceed its bucket depth (the node refuses less). */
export const MIN_DEPTH = POSTAGE_BUCKET_DEPTH + 1
/** The deepest batch listed: past it the count of what a batch holds would take longer than it is worth. */
export const MAX_LISTED_DEPTH = 32
const SECONDS_PER_DAY = 86_400
const BUCKETS = 2 ** POSTAGE_BUCKET_DEPTH
/** A batch stops taking chunks when any one of its buckets is full, so what it holds is what an upload reaches before that, with this chance of not reaching it. */
const NO_OVERFLOW_CHANCE = 0.95
export const NEARLY_FULL_AT = 0.8
export const NEARLY_EXPIRED_SECONDS = 3 * SECONDS_PER_DAY

/** The chance that none of the 65,536 buckets passes `capacity` chunks when `lambda` chunks land in each on average (Poisson). */
function noOverflow (lambda: number, capacity: number): number {
  // Each term is summed from its logarithm: the first is too small for a number once lambda passes about 745, and a product started from it stays zero.
  let logTerm = -lambda
  let within = Math.exp(logTerm)
  for (let k = 1; k <= capacity; k += 1) {
    logTerm += Math.log(lambda / k)
    within += Math.exp(logTerm)
  }
  return Math.exp(BUCKETS * Math.log1p(-Math.max(0, 1 - within)))
}

const effective = new Map<number, number>()

/** How many bytes of files a batch of `depth` takes before one bucket is full, at a 95% chance of reaching that far. */
export function effectiveBytes (depth: number): number {
  const known = effective.get(depth)
  if (known !== undefined) return known
  const capacity = 2 ** (depth - POSTAGE_BUCKET_DEPTH)
  let [low, high] = [0, capacity]
  for (let step = 0; step < 60; step += 1) {
    const middle = (low + high) / 2
    if (noOverflow(middle, capacity) >= NO_OVERFLOW_CHANCE) low = middle
    else high = middle
  }
  const bytes = Math.floor(low * BUCKETS) * CHUNK_BYTES
  effective.set(depth, bytes)
  return bytes
}

const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB'] as const

/** A size in the units a person reads, to two significant figures: 4,096 as `4 KB`, 5,000,000,000 as `4.7 GB`. */
export function sizeWords (bytes: number): string {
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) { value /= 1024; unit += 1 }
  const shown = value >= 100 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10
  return `${String(shown)} ${UNITS[unit] as string}`
}

/** How long a batch lasts, in words: `-1` is a price of nothing, which never runs out. */
export function daysLeftWords (seconds: number): string {
  if (seconds < 0) return 'no end in sight'
  if (seconds < SECONDS_PER_DAY) return seconds === 0 ? 'none left' : 'less than a day left'
  const days = Math.floor(seconds / SECONDS_PER_DAY)
  return `${String(days)} day${days === 1 ? '' : 's'} left`
}

const whole = (value: unknown, min: number, max: number): number | undefined => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined

export interface Stamp {
  readonly batchId: string
  readonly usable: boolean
  readonly propagating: boolean
  readonly exists: boolean
  readonly depth: number
  readonly bucketDepth: number
  readonly utilization: number
  /** Seconds the batch lasts at today's price, `-1` for a price of nothing. */
  readonly ttlSeconds: number
}

/** The batches the node's `/stamps` lists, or none when the body is not of that shape. */
export function parseStamps (body: unknown): Stamp[] {
  const list = typeof body === 'object' && body !== null ? (body as { stamps?: unknown }).stamps : undefined
  if (!Array.isArray(list)) return []
  const out: Stamp[] = []
  for (const entry of list as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue
    const s = entry as Record<string, unknown>
    const [depth, bucketDepth, utilization] = [whole(s['depth'], MIN_DEPTH, MAX_LISTED_DEPTH), whole(s['bucketDepth'], 0, 255), whole(s['utilization'], 0, 2 ** 31)]
    const ttl = typeof s['batchTTL'] === 'number' && Number.isSafeInteger(s['batchTTL']) ? s['batchTTL'] : undefined
    if (typeof s['batchID'] !== 'string' || !/^[0-9a-f]{64}$/.test(s['batchID']) || depth === undefined || bucketDepth === undefined || utilization === undefined || ttl === undefined) continue
    if (typeof s['usable'] !== 'boolean' || typeof s['exists'] !== 'boolean') continue
    out.push({ batchId: s['batchID'], usable: s['usable'], propagating: s['propagating'] === true, exists: s['exists'], depth, bucketDepth, utilization, ttlSeconds: ttl })
  }
  return out
}

/** The states a batch is in, in fixed words (a report states one of these and nothing else about a batch). */
export const BATCH_STATES = ['none', 'waiting', 'usable', 'nearly-full', 'nearly-expired', 'full', 'expired', 'rejected'] as const
export type BatchState = typeof BATCH_STATES[number]

/** How full the fullest bucket is, 0 to 1: the share an immutable batch is spent by, since it stops when one bucket is full. */
export function fillOf (stamp: Pick<Stamp, 'depth' | 'bucketDepth' | 'utilization'>): number {
  return Math.min(1, stamp.utilization / 2 ** Math.max(0, stamp.depth - stamp.bucketDepth))
}

export function batchStateOf (stamp: Stamp): BatchState {
  if (!stamp.exists || stamp.ttlSeconds === 0) return 'expired'
  if (!stamp.usable) return stamp.propagating ? 'waiting' : 'rejected'
  const fill = fillOf(stamp)
  if (fill >= 1) return 'full'
  if (stamp.ttlSeconds > 0 && stamp.ttlSeconds < NEARLY_EXPIRED_SECONDS) return 'nearly-expired'
  return fill >= NEARLY_FULL_AT ? 'nearly-full' : 'usable'
}

const STATE_WORDS: Readonly<Record<BatchState, string>> = {
  none: 'No storage.',
  waiting: 'Not usable yet. The network needs a moment to know the batch before an upload can use it.',
  usable: 'Ready to upload to.',
  'nearly-full': 'Nearly full. A larger batch is needed for more.',
  'nearly-expired': 'Nearly expired. What it holds stops being kept soon.',
  full: 'Full. No more can be uploaded to it.',
  expired: 'Expired. What it held is no longer kept.',
  rejected: 'The network does not accept this batch.'
}
export const stateWords = (state: BatchState): string => STATE_WORDS[state]
