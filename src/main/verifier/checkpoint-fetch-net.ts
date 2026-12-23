// The requests the checkpoint renewal makes: a GET of a beacon server's finalized header, block root or bootstrap, through Orivon's own
// request path so a tunnel and secure DNS apply (`ownFetch`); to a beacon server of the person's on this computer or their home
// network, straight over Node's sockets instead, never a proxy or a tunnel. Tied to Electron through `net`; the rule that decides
// what the answers are worth is checkpoint-fetch.ts.

import type { ClockReading } from '../../protocols/verifier-host/light-client/clock.js'
import type { WebFetch } from '../../protocols/verifier-host/egress.js'
import { BEACON_SILENCE_MS } from '../../protocols/verifier-host/pace.js'
import { ownFetch } from '../route/own-requests.js'
import { createLocalRpcFetch } from '../../protocols/verifier-host/local-rpc-fetch.js'
import { displayEndpoint } from '../../protocols/verifier-host/light-client/endpoint-mask.js'
import { BOOTSTRAP_SEGMENT, CutShort, MalformedAnswer, NotFoundAnswer, RateLimited } from './checkpoint-fetch.js'

/**
 * One request's whole time to answer; a whole attempt is cut off at `ATTEMPT_DEADLINE_MS` however many requests it makes.
 * A satellite or poor mobile link, with round trips of 600 ms and lost packets, spends several seconds on the name lookup,
 * the handshakes and their retransmissions before the answer starts. A silent server does not cost this long when others
 * agree (`GRACE_MS`).
 */
export const BEACON_TIMEOUT_MS = 15_000
/**
 * How long an answer that has begun may send nothing more before it is given up on, whatever is left of its time: the light
 * client's own limit (`BEACON_SILENCE_MS`). Some networks let a connection bring in about 16 kB and then nothing.
 */
export const BODY_SILENCE_MS = BEACON_SILENCE_MS
/** A finalized header is about a kilobyte: anything far beyond that is not one. */
export const MAX_ANSWER_BYTES = 64 * 1024
/** A bootstrap carries a 512-key sync committee and is about 55 kilobytes. */
export const MAX_BOOTSTRAP_BYTES = 512 * 1024

let localFetch: ReturnType<typeof createLocalRpcFetch> | undefined

/**
 * Rejects when the server cannot be reached or answers with an error status, with `NotFoundAnswer` on a 404, and with
 * `MalformedAnswer` when the body is not JSON or is too large. `local` is the address of the person's beacon server when it is
 * on this computer or their home network: a request under it is made by the local fetch, which refuses any other address. The
 * errors name the server masked, because its address may hold a key. `heard` is told the answer's `Date` header, when it has
 * one, with when the request left and the answer came; `arriving` each time more of the body is in. Rejects with `CutShort` when
 * the body stops part way.
 */
export async function beaconJson (url: string, local?: string, heard?: (reading: ClockReading) => void, arriving?: () => void): Promise<unknown> {
  const init = {
    headers: { accept: 'application/json' },
    // A cached answer would carry the time it was made, not the server's time now.
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(BEACON_TIMEOUT_MS)
  } as const
  let response: Response
  const sentAt = Date.now()
  if (local !== undefined && url.startsWith(local)) {
    localFetch ??= createLocalRpcFetch()
    response = await localFetch(url, init)
  } else {
    const { net } = await import('electron')
    response = await ownFetch(async (target, options) => await net.fetch(target, options))(url, init)
  }
  const serverMs = Date.parse(response.headers.get('date') ?? '')
  if (Number.isFinite(serverMs)) heard?.({ serverMs, sentAt, receivedAt: Date.now(), server: new URL(url).hostname })
  const shown = displayEndpoint(url)
  if (response.status === 404) throw new NotFoundAnswer(`${shown} answered 404`)
  if (response.status === 429) throw new RateLimited(`${shown} answered 429`, retryAfterMs(response.headers.get('retry-after')))
  // A checkpoint server says 500 "block not found" for a slot it has no block for.
  if (response.status === 500 && url.endsWith('/root') && (await readCapped(response, MAX_ANSWER_BYTES)).includes('block not found')) throw new NotFoundAnswer(`${shown} has no block there`)
  if (!response.ok) throw new Error(`${shown} answered ${String(response.status)}`)
  const text = await readCapped(response, url.includes(BOOTSTRAP_SEGMENT) ? MAX_BOOTSTRAP_BYTES : MAX_ANSWER_BYTES, arriving, shown)
  try {
    return JSON.parse(text)
  } catch {
    throw new MalformedAnswer(`${shown} did not answer with JSON`)
  }
}

/** The fetch a clock reading of a light client's server is made with: the same path as `beaconJson`, a server in `local` straight over Node's sockets. */
export function clockFetch (local: readonly string[]): WebFetch {
  const localOrigins = new Set(local.map((url) => new URL(url).origin))
  return async (url, init) => {
    const options = { ...init, cache: 'no-store', redirect: 'error', credentials: 'omit' } as const
    if (localOrigins.has(new URL(url).origin)) {
      localFetch ??= createLocalRpcFetch()
      return await localFetch(url, options)
    }
    const { net } = await import('electron')
    return await ownFetch(async (target, sent) => await net.fetch(target, sent))(url, options)
  }
}

/** A `Retry-After` given in seconds; a date is left to the default wait. */
function retryAfterMs (header: string | null): number | undefined {
  const seconds = header === null ? Number.NaN : Number(header.trim() || Number.NaN)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined
}

/** The body as text, at most `limit` bytes of it. Exported for its test. */
export async function readCapped (response: Response, limit: number, arriving?: () => void, shown = 'the server', silenceMs = BODY_SILENCE_MS): Promise<string> {
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stopped = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new CutShort(`${shown} stopped part way through its answer, after ${String(size)} bytes`)) }, silenceMs) })
    const { done, value } = await Promise.race([reader.read(), stopped]).catch((error: unknown) => {
      reader.cancel().catch(() => {})
      throw error
    }).finally(() => { clearTimeout(timer) })
    if (done) break
    arriving?.()
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new MalformedAnswer('the answer is larger than a header can be')
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}
