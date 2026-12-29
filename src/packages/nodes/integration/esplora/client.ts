// A client of the Esplora REST routes (the explorer API mempool.space and blockstream.info both serve), over an injected
// `fetch`. A read asks the servers in order and moves on when one cannot answer it; a broadcast is one POST to the first server
// and is never repeated or sent to another. Every answer is parsed strictly and read under a size cap.

export type EsploraFetch = (url: string, init?: RequestInit) => Promise<Response>

/** The largest answer read from one server. */
export const MAX_RESPONSE_BYTES = 1024 * 1024
/** Time one server gets to answer one read when the call names no deadline. */
export const ATTEMPT_MS = 12_000
/** Time a broadcast gets when the call names no deadline: it is sent once, so it is given the time the function allows. */
export const BROADCAST_MS = 30_000
/** Confirmed transactions in one page of an address's history. */
const PAGE_SIZE = 25
/** The transactions of one address this client lists; past it the history is `limit`, never cut short. */
export const MAX_ADDRESS_TXS = 1000
/** The largest transaction the Bitcoin module carries. */
export const MAX_TX_BYTES = 400_000

export type EsploraFailure = 'invalid' | 'unavailable' | 'limit'

export class EsploraError extends Error {
  override readonly name = 'EsploraError'
  constructor (readonly failure: EsploraFailure, message: string) { super(message) }
}

export interface Utxo { readonly txid: string, readonly index: number, readonly sats: number, readonly height: number | null }
export interface TxStatus { readonly confirmed: boolean, readonly height: number | null }
export interface AddressTx { readonly txid: string, readonly height: number | null, readonly sats: number }
/** What spends an output: nothing the server lists, or a transaction, with the height of the block that has it (null while it is only in a mempool). */
export type Outspend = { readonly spent: false } | { readonly spent: true, readonly txid: string, readonly height: number | null }
/** Fee rates in satoshis per virtual byte for confirmation within 1, 3, 6 and 144 blocks. */
export interface FeeRates { readonly fastest: number, readonly fast: number, readonly normal: number, readonly economy: number }

export interface EsploraOptions {
  readonly fetch: EsploraFetch
  /** Base URLs without a trailing slash, in the order they are asked. A broadcast uses the first alone. */
  readonly endpoints: readonly string[]
  readonly attemptMs?: number
  readonly now?: () => number
}

export interface EsploraCall {
  readonly signal?: AbortSignal
  /** When the call must be over (milliseconds since the epoch): a read gives each server a share of what is left, so a server that never answers does not use the time the next one needs. */
  readonly deadlineAt?: number
}

export interface EsploraClient {
  utxos: (address: string, call?: EsploraCall) => Promise<readonly Utxo[]>
  /** The status of a transaction, or null when no server knows it. */
  tx: (txid: string, call?: EsploraCall) => Promise<TxStatus | null>
  /** The raw bytes of a transaction, or null when no server knows it. */
  txHex: (txid: string, call?: EsploraCall) => Promise<Uint8Array | null>
  /** What spends output `vout` of a transaction, or null when no server knows the transaction. */
  outspend: (txid: string, vout: number, call?: EsploraCall) => Promise<Outspend | null>
  feeEstimates: (call?: EsploraCall) => Promise<FeeRates>
  tip: (call?: EsploraCall) => Promise<number>
  /** The transactions touching an address, newest first, unconfirmed ones first of all; from `sinceHeight` on when it is given. */
  addressTxs: (address: string, call?: EsploraCall & { readonly sinceHeight?: number }) => Promise<readonly AddressTx[]>
  /** Sends a signed transaction to the first server once. Answers its id. */
  broadcast: (transaction: Uint8Array, call?: EsploraCall) => Promise<string>
}

const ADDRESS = /^[A-Za-z0-9]{14,100}$/
const TXID = /^[0-9a-f]{64}$/i
const HEX = /^(?:[0-9a-f]{2})+$/i

const unavailable = (why: string): EsploraError => new EsploraError('unavailable', why)
const record = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unavailable('the server answered something other than an object')
  return value as Record<string, unknown>
}
const whole = (value: unknown, max = Number.MAX_SAFE_INTEGER): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) throw unavailable('the server answered a number that is not a count')
  return value
}

function statusOf (value: unknown): TxStatus {
  const status = record(value)
  if (typeof status['confirmed'] !== 'boolean') throw unavailable('the server answered a status with no confirmed flag')
  return { confirmed: status['confirmed'], height: status['confirmed'] ? whole(status['block_height'], 100_000_000) : null }
}

function outspendOf (value: unknown): Outspend {
  const found = record(value)
  if (typeof found['spent'] !== 'boolean') throw unavailable('the server answered an output with no spent flag')
  if (!found['spent']) return { spent: false }
  return { spent: true, txid: txidOf(found['txid']), height: statusOf(found['status']).height }
}

function txidOf (value: unknown): string {
  if (typeof value !== 'string' || !TXID.test(value)) throw unavailable('the server answered a transaction id that is not one')
  return value.toLowerCase()
}

function utxoOf (value: unknown): Utxo {
  const coin = record(value)
  return { txid: txidOf(coin['txid']), index: whole(coin['vout'], 4_294_967_295), sats: whole(coin['value'], 2_100_000_000_000_000), height: statusOf(coin['status']).height }
}

/** Bech32 addresses are one address in either case; the others are exact. */
const sameAddress = (a: string, b: string): boolean => a === b || (/^(?:bc|tb|bcrt)1/i.test(a) && a.toLowerCase() === b.toLowerCase())

function amountAt (outputs: unknown, address: string): number {
  if (!Array.isArray(outputs)) throw unavailable('the server answered a transaction with no outputs list')
  let sum = 0
  for (const output of outputs) {
    const entry = output === null ? undefined : record(output)
    if (entry === undefined || typeof entry['scriptpubkey_address'] !== 'string' || !sameAddress(entry['scriptpubkey_address'], address)) continue
    sum += whole(entry['value'], 2_100_000_000_000_000)
  }
  return sum
}

function addressTxOf (value: unknown, address: string): AddressTx {
  const tx = record(value)
  if (!Array.isArray(tx['vin'])) throw unavailable('the server answered a transaction with no inputs list')
  const spent = amountAt(tx['vin'].map((input: unknown) => record(input)['prevout']), address)
  return { txid: txidOf(tx['txid']), height: statusOf(tx['status']).height, sats: amountAt(tx['vout'], address) - spent }
}

function bytesFromHex (text: string): Uint8Array {
  const hex = text.trim()
  if (!HEX.test(hex)) throw unavailable('the server answered a transaction that is not hexadecimal')
  const bytes = new Uint8Array(hex.length / 2)
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = Number.parseInt(hex.slice(at * 2, at * 2 + 2), 16)
  if (bytes.length > MAX_TX_BYTES) throw unavailable('the server answered a transaction past the limit')
  return bytes
}

const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/** The rate for confirmation within `target` blocks: that target's estimate, else the nearest faster one, never a slower one. */
function rateFor (estimates: Record<string, unknown>, target: number): number {
  let best: { blocks: number, rate: number } | undefined
  for (const [key, rate] of Object.entries(estimates)) {
    const blocks = Number(key)
    if (!Number.isInteger(blocks) || blocks > target || typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) continue
    if (best === undefined || blocks > best.blocks) best = { blocks, rate }
  }
  if (best === undefined) throw unavailable('the server gave no fee estimate for that target')
  return best.rate
}

/** Reads the body up to the cap; a longer answer is cancelled and is not an answer, and neither is one that did not end before `signal` did. */
async function bodyOf (response: Response, signal: AbortSignal): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) return ''
  // A fetch that honours the signal ends the body itself; this ends a body that outlives it, which a read of it would wait for.
  const stop = (): void => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await readUpTo(reader, signal)
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

async function readUpTo (reader: ReadableStreamDefaultReader<Uint8Array>, signal: AbortSignal): Promise<string> {
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (signal.aborted) throw unavailable('the server did not finish its answer in time')
    if (done) break
    size += value.byteLength
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {})
      throw unavailable('the server answered more than the limit')
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { all.set(chunk, at); at += chunk.byteLength }
  return new TextDecoder().decode(all)
}

export function createEsploraClient ({ fetch, endpoints, attemptMs = ATTEMPT_MS, now = Date.now }: EsploraOptions): EsploraClient {
  if (endpoints.length === 0) throw new Error('an Esplora client needs a server to ask')

  /** One request to one server: `text` of a 2xx, `null` for a 404, a failure for anything else. */
  async function once (base: string, path: string, call: EsploraCall | undefined, limitMs: number, init?: RequestInit): Promise<string | null> {
    const signal = call?.signal === undefined ? AbortSignal.timeout(limitMs) : AbortSignal.any([call.signal, AbortSignal.timeout(limitMs)])
    try {
      const response = await fetch(`${base}${path}`, { ...init, signal })
      if (!response.ok) {
        if (response.status === 400) {
          // A listing past the server's own cap is a limit; a refused broadcast is only ever invalid.
          if (init?.method !== 'POST' && /too many/i.test(await bodyOf(response, signal).catch(() => ''))) throw new EsploraError('limit', 'the address has more than the server lists')
          throw new EsploraError('invalid', 'the server refused the request')
        }
        // Not waited for: a body nobody reads is closed in the background.
        void response.body?.cancel().catch(() => {})
        if (response.status === 404) return null
        throw unavailable(`the server answered ${String(response.status)}`)
      }
      return await bodyOf(response, signal)
    } catch (error) {
      if (error instanceof EsploraError) throw error
      if (call?.signal?.aborted === true) throw call.signal.reason ?? error
      throw unavailable('the server could not be reached')
    }
  }

  /** `read` of the first server that answers; one that cannot, or answers what is not an answer, is passed over. Null when the servers that answered all say they have none of it. */
  async function ask<T> (path: string, call: EsploraCall | undefined, read: (text: string) => T): Promise<T | null> {
    let last: EsploraError = unavailable('no server answered')
    let missing = false
    for (const [at, base] of endpoints.entries()) {
      // The servers still to be asked share what is left of the call.
      const share = call?.deadlineAt === undefined ? attemptMs : Math.max(1, Math.floor(Math.min(attemptMs, (call.deadlineAt - now()) / (endpoints.length - at))))
      try {
        const text = await once(base, path, call, share)
        if (text === null) { missing = true; continue }
        return read(text)
      } catch (error) {
        if (!(error instanceof EsploraError) || error.failure === 'invalid') throw error
        last = error
      }
    }
    if (missing) return null
    throw last
  }

  const json = (text: string): unknown => {
    try { return JSON.parse(text) } catch { throw unavailable('the server answered what is not JSON') }
  }
  const required = async <T>(path: string, call: EsploraCall | undefined, read: (text: string) => T): Promise<T> => {
    const answer = await ask(path, call, read)
    if (answer === null) throw unavailable('the server does not have that')
    return answer
  }
  const address = (value: string): string => {
    if (!ADDRESS.test(value)) throw new EsploraError('invalid', 'not an address')
    return value
  }
  const txid = (value: string): string => {
    if (!TXID.test(value)) throw new EsploraError('invalid', 'not a transaction id')
    return value.toLowerCase()
  }
  const pageOf = (text: string, wanted: string): AddressTx[] => {
    const page = json(text)
    if (!Array.isArray(page)) throw unavailable('the server answered a history that is not a list')
    return page.map((entry: unknown) => addressTxOf(entry, wanted))
  }

  return {
    async utxos (wanted, call) {
      const coins = await required(`/address/${address(wanted)}/utxo`, call, (text) => {
        const list = json(text)
        if (!Array.isArray(list)) throw unavailable('the server answered a coin list that is not a list')
        if (list.length > 1000) throw unavailable('the server listed more coins than the limit')
        return list.map(utxoOf)
      })
      return coins
    },
    async tx (id, call) {
      return await ask(`/tx/${txid(id)}/status`, call, (text) => statusOf(json(text)))
    },
    async txHex (id, call) {
      return await ask(`/tx/${txid(id)}/hex`, call, bytesFromHex)
    },
    async outspend (id, vout, call) {
      if (!Number.isSafeInteger(vout) || vout < 0 || vout > 4_294_967_295) throw new EsploraError('invalid', 'not an output index')
      return await ask(`/tx/${txid(id)}/outspend/${String(vout)}`, call, (text) => outspendOf(json(text)))
    },
    async feeEstimates (call) {
      return await required('/fee-estimates', call, (text) => {
        const estimates = record(json(text))
        return { fastest: rateFor(estimates, 1), fast: rateFor(estimates, 3), normal: rateFor(estimates, 6), economy: rateFor(estimates, 144) }
      })
    },
    async tip (call) {
      return await required('/blocks/tip/height', call, (text) => {
        if (!/^\d{1,9}$/.test(text.trim())) throw unavailable('the server answered a height that is not a number')
        return Number(text.trim())
      })
    },
    async addressTxs (wanted, call) {
      const base = `/address/${address(wanted)}/txs`
      const since = call?.sinceHeight ?? 0
      const found: AddressTx[] = []
      let path = base
      for (;;) {
        const page = await required(path, call, (text) => pageOf(text, wanted))
        const chain = page.filter((entry) => entry.height !== null)
        found.push(...page)
        // Pages arrive newest first: once a page ends below the height asked for, the rest is older still.
        const oldest = chain.at(-1)
        // A page may hold fewer than PAGE_SIZE confirmed transactions because unconfirmed ones share it: the whole page decides.
        const more = page.length >= PAGE_SIZE && (oldest === undefined || (oldest.height ?? 0) >= since)
        if (found.length > MAX_ADDRESS_TXS && more) throw new EsploraError('limit', 'the address has more transactions than the limit')
        if (!more) break
        path = oldest === undefined ? `${base}/chain` : `${base}/chain/${oldest.txid}`
      }
      const kept = found.filter((entry) => entry.height === null || entry.height >= since)
      if (kept.length > MAX_ADDRESS_TXS) throw new EsploraError('limit', 'the address has more transactions than the limit')
      return kept
    },
    async broadcast (transaction, call) {
      // Once, to the first server: a second send, here or elsewhere, could be a different outcome of the same spend.
      const limit = call?.deadlineAt === undefined ? BROADCAST_MS : Math.max(1, call.deadlineAt - now())
      const text = await once(endpoints[0] as string, '/tx', call, limit, { method: 'POST', body: hexOf(transaction), headers: { 'content-type': 'text/plain' } })
      if (text === null || !TXID.test(text.trim())) throw unavailable('the server did not answer with a transaction id')
      return text.trim().toLowerCase()
    }
  }
}
