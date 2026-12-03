// The bytes of one piece of an EthStorage file, asked of EthStorage's server and not yet checked: one JSON-RPC `eth_call` of `readChunk(bytes,uint256)`
// at the directory contract, through the `fetch` this is handed. What the server answers is bounded (bytes, time, shape) before it is read, and
// whatever it says about itself is kept as the server's own words, cut and plain. The check against Ethereum is `commit.ts`'s.
import { AbiError, encodeCall } from '../abi.js'
import { decode } from '../abi-decode.js'
import { concat, fromHex, toHex } from '../bytes.js'
import { MAX_PIECE_BYTES } from './blob.js'
import { EthStorageError } from './errors.js'
import { ETHSTORAGE_LIMITS } from './limits.js'

/** EthStorage mainnet's JSON-RPC, run by the EthStorage team: the one server a piece is asked of. */
export const ETHSTORAGE_HOST = 'rpc.mainnet.ethstorage.io:9545'
export const ETHSTORAGE_RPC = `https://${ETHSTORAGE_HOST}`

/** The most characters of the server's own words kept in an error. */
const SERVER_SAID_CHARS = 200

/** The `fetch` of the page, which sends the request through the browser's own sockets. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>

export interface PieceSourceOptions {
  readonly fetch: Fetch
  /** An `https:` address, `ETHSTORAGE_RPC` by default. */
  readonly rpc?: string
  readonly limits?: { readonly [K in keyof typeof ETHSTORAGE_LIMITS]?: number }
}

/** The server's words with their control and formatting characters (line breaks and direction overrides too) taken out, cut. */
export function plainWords (text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, SERVER_SAID_CHARS)
}

/** The bytes of an answer, never more than `limit`: past it `tooLarge`, or with `cut` the first `limit` bytes. */
async function readLimited (response: Response, limit: number, cut = false): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (!cut && declared > limit) {
    await response.body?.cancel().catch(() => undefined)
    throw new EthStorageError('tooLarge', { what: 'answer', limit })
  }
  const body = response.body
  if (body === null) {
    const all = new Uint8Array(await response.arrayBuffer())
    if (all.length > limit && !cut) throw new EthStorageError('tooLarge', { what: 'answer', limit })
    return all.subarray(0, limit)
  }
  const reader = body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    parts.push(value)
    if (total > limit) {
      await reader.cancel().catch(() => undefined)
      if (!cut) throw new EthStorageError('tooLarge', { what: 'answer', limit })
      break
    }
  }
  return concat(...parts).subarray(0, limit)
}

/** What a non-OK answer means: `unavailable` with its status. What the body says is kept as `serverSaid`, bounded and plain, and decides nothing. */
async function failureOf (response: Response, limit: number): Promise<EthStorageError> {
  const said = plainWords(new TextDecoder().decode(await readLimited(response, limit, true).catch(() => new Uint8Array(0))))
  return new EthStorageError('unavailable', { reason: 'status', status: response.status, ...(said === '' ? {} : { serverSaid: said }) })
}

/** The piece in a JSON-RPC answer, as the server's bytes. */
function pieceOf (text: string): Uint8Array {
  const malformed = (detail: string): EthStorageError => new EthStorageError('unavailable', { reason: 'malformed', detail })
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw malformed('not JSON')
  }
  if (typeof json !== 'object' || json === null) throw malformed('not an object')
  const { result, error } = json as { result?: unknown, error?: { code?: unknown, message?: unknown } | null }
  if (error !== undefined && error !== null) {
    const said = typeof error.message === 'string' ? plainWords(error.message) : ''
    throw new EthStorageError('unavailable', { reason: 'rpc-error', code: typeof error.code === 'number' ? error.code : null, ...(said === '' ? {} : { serverSaid: said }) })
  }
  if (typeof result !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(result)) throw malformed('no result')
  let decoded: readonly unknown[]
  try {
    decoded = decode(['bytes', 'bool'], fromHex(result))
  } catch (failure) {
    if (failure instanceof AbiError) throw malformed('not (bytes, bool)')
    throw failure
  }
  const [data, exist] = decoded as [Uint8Array, boolean]
  if (!exist) throw new EthStorageError('unavailable', { reason: 'missing' })
  if (data.length > MAX_PIECE_BYTES) throw new EthStorageError('tooLarge', { what: 'piece', limit: MAX_PIECE_BYTES })
  return data.slice()
}

/** Asks the server for one piece. `signal` fires when the piece is no longer wanted. Rejects with an `EthStorageError`, or `aborted` when the signal fired. */
export type PieceSource = (address: string, name: Uint8Array, chunk: number, signal: AbortSignal) => Promise<Uint8Array>

export function createPieceSource (options: PieceSourceOptions): PieceSource {
  const rpc = new URL(options.rpc ?? ETHSTORAGE_RPC)
  if (rpc.protocol !== 'https:' || rpc.username !== '' || rpc.password !== '') throw new TypeError('the EthStorage server is an https: address without credentials')
  const limits = { ...ETHSTORAGE_LIMITS, ...options.limits }
  return async (address, name, chunk, cancelled) => {
    const data = encodeCall('readChunk(bytes,uint256)', [name, BigInt(chunk)])
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: address.toLowerCase(), data: `0x${toHex(data)}` }, 'latest'] })
    const controller = new AbortController()
    const stop = (): void => { controller.abort() }
    if (cancelled.aborted) throw new DOMException('the piece is no longer wanted', 'AbortError')
    cancelled.addEventListener('abort', stop, { once: true })
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, limits.timeoutMs)
    try {
      const response = await options.fetch(rpc.href, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer'
      })
      if (!response.ok) throw await failureOf(response, limits.errorBytes)
      return pieceOf(new TextDecoder().decode(await readLimited(response, limits.answerBytes)))
    } catch (error) {
      if (cancelled.aborted) throw new DOMException('the piece is no longer wanted', 'AbortError')
      if (error instanceof EthStorageError) throw error
      if (timedOut) throw new EthStorageError('timeout', { reason: 'no-answer', limit: limits.timeoutMs }, error)
      throw new EthStorageError('unavailable', { reason: 'network' }, error)
    } finally {
      clearTimeout(timer)
      cancelled.removeEventListener('abort', stop)
    }
  }
}
