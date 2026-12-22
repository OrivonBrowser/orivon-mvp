// The per-origin call-rate limits on CONTROL_CHANNEL (T11b's token-bucket
// half), and which budget each method draws on. See ./README.md's Design
// notes for why handle-scoped I/O has a budget of its own and why that
// budget paces rather than refuses.

import type { ControlMethod } from './ipc-validation.js'
import { createPacingLimiter, createTokenBucketLimiter } from './token-bucket.js'
import type { RateLimiter } from './token-bucket.js'

/**
 * Calls against a handle the origin already holds (the next read of a stream it opened, `use.next`, included), and `net.cancel` and
 * `use.cancel` (which free a pending dial, call or stream and so must never wait behind the control budget the requests they cancel
 * drew on): no path to confine, no grant to consult, no new resource.
 * Everything else, including the `fs.dir*`
 * calls (each one names a path inside a picked folder), is a control call.
 */
const HANDLE_IO_METHODS: ReadonlySet<string> = new Set<ControlMethod>([
  'fs.read', 'fs.write', 'fs.fstat', 'fs.truncate', 'fs.sync', 'fs.close',
  'net.close', 'net.setNoDelay', 'net.setKeepAlive', 'net.cancel', 'use.next', 'use.cancel',
  // The exit poll of a worker the origin holds: refused on the control budget, a busy page would hear of the exit late.
  'bare.awaitExit'
])

export interface ControlLimiter extends RateLimiter {
  /** The handle-I/O budget. Absent (a test double) means handle-scoped calls fall back to `tryConsume`. */
  readonly admitHandleIo?: (origin: string) => Promise<boolean>
}

// Provisional (open-questions.md A38), not owner decisions.
const CONTROL_CAPACITY = 200
const CONTROL_REFILL_PER_SECOND = 100
const HANDLE_IO_CAPACITY = 4096
const HANDLE_IO_REFILL_PER_SECOND = 4096
const HANDLE_IO_MAX_WAIT_MS = 1_000

/** The calls that hand the broker credentials to parse, and where in the payload they are. */
const CREDENTIAL_METHODS: ReadonlySet<string> = new Set<ControlMethod>(['net.listenSecure', 'net.connectSecure'])
const CREDENTIAL_KEYS = ['cert', 'key', 'pfx', 'passphrase', 'ca'] as const
/** One token for the first 4 KiB of credentials and one more for each 4 KiB beyond: parsing them is the broker thread's time (security-model.md T11d). PROVISIONAL. */
const CREDENTIAL_BYTES_PER_TOKEN = 4 * 1024
/** More `ca` entries than a call may carry are refused when the payload is checked; the charge reads no further. */
const CA_ENTRIES_CHARGED = 65

/** The bytes one credential value carries, or 0 for a value of any other shape: this runs before the payload is validated. */
function credentialBytes (value: unknown): number {
  if (typeof value === 'string') return value.length
  if (value instanceof Uint8Array) return value.byteLength
  if (!Array.isArray(value)) return 0
  let bytes = 0
  for (let index = 0; index < Math.min(value.length, CA_ENTRIES_CHARGED); index += 1) {
    const entry: unknown = value[index]
    if (typeof entry === 'string') bytes += entry.length
  }
  return bytes
}

/**
 * How many tokens of the control budget a call spends: one, and for `net.listenSecure` and `net.connectSecure` one more
 * for each 4 KiB of credentials they carry beyond the first, up to the whole bucket. Read from the payload before it is
 * validated, in constant time per entry, so a hostile payload cannot make the charge itself expensive.
 */
export function controlCost (method: string, payload: unknown): number {
  if (!CREDENTIAL_METHODS.has(method) || typeof payload !== 'object' || payload === null) return 1
  let bytes = 0
  for (const key of CREDENTIAL_KEYS) bytes += credentialBytes((payload as Record<string, unknown>)[key])
  return Math.min(CONTROL_CAPACITY, Math.max(1, Math.ceil(bytes / CREDENTIAL_BYTES_PER_TOKEN)))
}

/** False when `method`'s budget refuses `origin`. No limiter at all admits everything. `payload` prices the calls that carry credentials. */
export async function admitControlCall (limiter: ControlLimiter | undefined, origin: string, method: string, payload?: unknown): Promise<boolean> {
  if (limiter === undefined) return true
  if (HANDLE_IO_METHODS.has(method) && limiter.admitHandleIo !== undefined) return await limiter.admitHandleIo(origin)
  return limiter.tryConsume(origin, controlCost(method, payload))
}

/** The production pair: the shared control bucket, and the pacing budget handle-scoped I/O draws on instead. */
export function createControlLimiter (now: () => number): ControlLimiter {
  const control = createTokenBucketLimiter({ capacity: CONTROL_CAPACITY, refillPerSecond: CONTROL_REFILL_PER_SECOND, now })
  const handleIo = createPacingLimiter({
    capacity: HANDLE_IO_CAPACITY,
    refillPerSecond: HANDLE_IO_REFILL_PER_SECOND,
    maxWaitMs: HANDLE_IO_MAX_WAIT_MS,
    now
  })
  return { tryConsume: control.tryConsume, admitHandleIo: handleIo.admit }
}
