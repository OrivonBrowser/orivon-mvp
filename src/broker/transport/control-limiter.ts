// The per-origin call-rate limits on CONTROL_CHANNEL (T11b's token-bucket
// half), and which budget each method draws on. See ./README.md's Design
// notes for why handle-scoped I/O has a budget of its own and why that
// budget paces rather than refuses.

import type { ControlMethod } from './ipc-validation.js'
import { createPacingLimiter, createTokenBucketLimiter } from './token-bucket.js'
import { createWeighedLane, extraTokens, isWeighedMethod } from './weighed-calls.js'
import type { RateLimiter } from './token-bucket.js'

/**
 * Calls against a handle the origin already holds (the next read of a stream it opened, `use.next`, included), and `net.cancel` and
 * `use.cancel` (which free a pending dial, call or stream and so must never wait behind the control budget the requests they cancel
 * drew on): no path to confine, no grant to consult, no new resource.
 */
const HANDLE_IO_METHODS: ReadonlySet<string> = new Set<ControlMethod>([
  'fs.read', 'fs.write', 'fs.fstat', 'fs.truncate', 'fs.sync', 'fs.close', 'fs.watchNext',
  'net.close', 'net.setNoDelay', 'net.setKeepAlive', 'net.cancel', 'use.next', 'use.cancel',
  // The exit poll of a worker the origin holds: refused on the control budget, a busy page would hear of the exit late.
  'bare.awaitExit'
])

/**
 * File calls that name a path, on the app's own files (`fs.*`) or inside a picked folder (`fs.dir*`): no dialog and
 * nothing new reached, and a program that works on many small files makes thousands. `fs.userSelected` is not one: it
 * shows a dialog.
 */
const PATH_IO_METHODS: ReadonlySet<string> = new Set<ControlMethod>([
  'fs.readFile', 'fs.writeFile', 'fs.mkdir', 'fs.readdir', 'fs.stat', 'fs.rm', 'fs.rename', 'fs.open',
  'fs.rmdir', 'fs.utimes', 'fs.chmod', 'fs.dirRmdir',
  'fs.dirReaddir', 'fs.dirStat', 'fs.dirMkdir', 'fs.dirRm', 'fs.dirRename', 'fs.dirReadFile', 'fs.dirWriteFile', 'fs.dirOpen', 'fs.dirWatch'
])

export interface ControlLimiter extends RateLimiter {
  /** The path-call budget. Absent (a test double) means path calls fall back to `tryConsume`. */
  readonly admitPathIo?: (origin: string) => Promise<boolean>
  /** The path-call budget for the synchronous channel, which cannot wait. Absent, as above. */
  readonly tryPathIo?: (origin: string) => boolean
  /** Runs an admitted call, holding one whose work grows with what it names to the price of its size (`./weighed-calls.ts`). */
  readonly weigh?: <T>(origin: string, method: string, payload: unknown, abandoned: AbortSignal, work: () => Promise<T>) => Promise<T>
  /** The synchronous channel's price for the size of a call it has run: its calls are one at a time, so the debt is enough. */
  readonly chargePathIo?: (origin: string, method: string, payload: unknown, result: unknown) => void
  /** The handle-I/O budget. Absent (a test double) means handle-scoped calls fall back to `tryConsume`. */
  readonly admitHandleIo?: (origin: string) => Promise<boolean>
}

// Provisional (open-questions.md A38), not owner decisions.
const CONTROL_CAPACITY = 200
const CONTROL_REFILL_PER_SECOND = 100
const HANDLE_IO_CAPACITY = 4096
const HANDLE_IO_REFILL_PER_SECOND = 4096
const HANDLE_IO_MAX_WAIT_MS = 1_000
const PATH_IO_CAPACITY = 800
const PATH_IO_REFILL_PER_SECOND = 800
const PATH_IO_MAX_WAIT_MS = 1_000
/**
 * How deep in debt the path budget may be for a synchronous call to still go through: the most the waiting calls can
 * owe (`PATH_IO_MAX_WAIT_MS` of refill) and as much again, so that a burst of asynchronous calls does not refuse
 * every synchronous one.
 */
const PATH_IO_SYNC_MAX_DEBT = 2 * PATH_IO_REFILL_PER_SECOND * PATH_IO_MAX_WAIT_MS / 1000
const WEIGHED_AT_ONCE = 2
const WEIGHED_MAX_WAITING = 512
const WEIGHED_MAX_WAITING_BYTES = 512 * 1024 * 1024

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
  if (PATH_IO_METHODS.has(method) && limiter.admitPathIo !== undefined) return await limiter.admitPathIo(origin)
  return limiter.tryConsume(origin, controlCost(method, payload))
}

/** Runs a call `admitControlCall` let through, at the price of its size when the limiter weighs calls. */
export async function runAdmittedCall<T> (
  limiter: ControlLimiter | undefined, origin: string, method: string, payload: unknown, abandoned: AbortSignal, work: () => Promise<T>
): Promise<T> {
  return limiter?.weigh === undefined ? await work() : await limiter.weigh(origin, method, payload, abandoned, work)
}

/** The production budgets: the shared control bucket, and the two pacing ones, for calls on a held handle and for path calls. */
export function createControlLimiter (now: () => number): ControlLimiter {
  const control = createTokenBucketLimiter({ capacity: CONTROL_CAPACITY, refillPerSecond: CONTROL_REFILL_PER_SECOND, now })
  const handleIo = createPacingLimiter({
    capacity: HANDLE_IO_CAPACITY,
    refillPerSecond: HANDLE_IO_REFILL_PER_SECOND,
    maxWaitMs: HANDLE_IO_MAX_WAIT_MS,
    now
  })
  const pathIo = createPacingLimiter({
    capacity: PATH_IO_CAPACITY,
    refillPerSecond: PATH_IO_REFILL_PER_SECOND,
    maxWaitMs: PATH_IO_MAX_WAIT_MS,
    now
  })
  const weighed = createWeighedLane({
    atOnce: WEIGHED_AT_ONCE,
    maxWaiting: WEIGHED_MAX_WAITING,
    maxWaitingBytes: WEIGHED_MAX_WAITING_BYTES,
    msPerToken: 1000 / PATH_IO_REFILL_PER_SECOND,
    now
  })
  return {
    tryConsume: control.tryConsume,
    admitHandleIo: handleIo.admit,
    admitPathIo: pathIo.admit,
    tryPathIo: (origin) => pathIo.tryAdmit(origin, PATH_IO_SYNC_MAX_DEBT),
    weigh: async (origin, method, payload, abandoned, work) =>
      isWeighedMethod(method) ? await weighed.run(origin, { method, payload, abandoned }, work) : await work(),
    chargePathIo: (origin, method, payload, result) => {
      const tokens = extraTokens(method, payload, result)
      if (tokens > 0) pathIo.charge(origin, tokens)
    }
  }
}
