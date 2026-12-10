// The Pinning Service API as one service speaks it: the requests Orivon makes and how each answer is read. The token is in the Authorization header of
// the request and nowhere else, and no word the person is shown comes from the service's text except a plain error code and the detail of a failed pin,
// which is cut to plain text first. Pure over the `fetch` it is given.

import { canonicalCid } from '../../../protocols/ipfs/names.js'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** The most bytes of one answer that are read. */
export const MAX_ANSWER_BYTES = 1_048_576
/** The most pins one answer may list, and the most content ids one list asks for. */
export const MAX_LISTED = 1000
export const CID_BATCH = 16
/** The longest detail of a failed pin that is shown. */
export const MAX_DETAIL = 160
/** The longest name of a pin that is read: it is compared, never shown. */
export const MAX_NAME = 200
const DEFAULT_TIMEOUT_MS = 15_000
const STATUSES = ['queued', 'pinning', 'pinned', 'failed'] as const
export type PinStatusName = typeof STATUSES[number]

/** Why a request to a service did not end well: the kinds of failure each answer is read for. */
export const FAILURE_KINDS = ['token', 'funds', 'refused', 'rate', 'server', 'network', 'timeout', 'shape', 'redirect', 'local-address'] as const
export type FailureKind = typeof FAILURE_KINDS[number]
export interface WireFailure {
  readonly kind: FailureKind
  readonly words: string
}
export type WireResult<T> = { readonly ok: true, readonly value: T } | { readonly ok: false, readonly failure: WireFailure }

/** One pin as the service reports it: its request id, its state, the content id it says it holds (as the canonical CIDv1), the name it was made under and, for a failed one, why. */
export interface WirePin {
  readonly requestId: string
  readonly status: PinStatusName
  readonly cid: string
  readonly name: string | undefined
  readonly detail: string | undefined
}

/** The name `add` gives the pin of a folder: the only mark that tells a pin the browser made from one the person made at the same service. */
export const pinNameOf = (cid: string): string => `Orivon ${cid.slice(0, 16)}`

/** Whether the browser made this pin, by the name `add` writes for the content id it holds. A pin made at the service by the person is never the browser's to remove. */
export const madeByOrivon = (pin: Pick<WirePin, 'cid' | 'name'>): boolean => pin.name?.startsWith(pinNameOf(pin.cid)) === true

export interface PinWire {
  /** Whether the address answers the API, and the token is accepted. */
  check: (signal?: AbortSignal) => Promise<WireResult<undefined>>
  /** Every pin of these content ids, in any state. */
  find: (cids: readonly string[], signal?: AbortSignal) => Promise<WireResult<readonly WirePin[]>>
  add: (cid: string, origins: readonly string[], signal?: AbortSignal) => Promise<WireResult<WirePin>>
  /** Removes the pin; one the service no longer has is as removed. */
  remove: (requestId: string, signal?: AbortSignal) => Promise<WireResult<undefined>>
}

export interface PinWireOptions {
  readonly fetch: Fetch
  /** The service's API address, with no trailing slash. */
  readonly base: string
  readonly token: string
  readonly timeoutMs?: number
}

/** What each failure says, in words the person is shown. */
export const FAILURE_WORDS: Readonly<Record<FailureKind, string>> = {
  token: 'the service did not accept the token',
  funds: 'the service says the account has no funds left',
  refused: 'the service refused the request',
  rate: 'the service is limiting requests, so it will be asked again later',
  server: 'the service had an error of its own',
  network: 'the service could not be reached',
  timeout: 'the service did not answer in time',
  shape: 'this is not how a pinning service answers',
  redirect: 'the service answered with a redirect, which is not followed',
  'local-address': 'the road to the service leads to this computer or a local network, so it was not used'
}

const failure = (kind: FailureKind, extra = ''): { readonly ok: false, readonly failure: WireFailure } => ({ ok: false, failure: { kind, words: extra === '' ? FAILURE_WORDS[kind] : `${FAILURE_WORDS[kind]} (${extra})` } })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** The service's own error code, kept only when it is a plain machine code. */
const PLAIN_CODE = /^[A-Z][A-Z0-9_]{2,39}$/u

/** Plain text of a bounded length: no control or format character, no token, one line. */
export function plainText (text: string, token: string): string {
  let clean = text
  for (const secret of new Set([token, encodeURIComponent(token)])) if (secret !== '') clean = clean.split(secret).join('')
  clean = clean.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  return [...clean].slice(0, MAX_DETAIL).join('').trim()
}

async function bodyOf (response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (reader === undefined) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const step = await reader.read()
      if (step.done) break
      size += step.value.byteLength
      if (size > MAX_ANSWER_BYTES) throw new Error('too long')
      chunks.push(step.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { whole.set(chunk, at); at += chunk.byteLength }
  return JSON.parse(new TextDecoder().decode(whole)) as unknown
}

/** The status of a refusal read as a kind, with the service's error code when it sent one. */
function refusal (status: number, body: unknown): { readonly ok: false, readonly failure: WireFailure } {
  const reason = isRecord(body) && isRecord(body['error']) ? body['error']['reason'] : undefined
  const code = typeof reason === 'string' && PLAIN_CODE.test(reason) ? reason : ''
  if (status === 401 || status === 403) return failure('token')
  if (status === 409 && code === 'INSUFFICIENT_FUNDS') return failure('funds')
  if (status === 429) return failure('rate')
  if (status >= 500) return failure('server')
  return failure('refused', code)
}

function pinOf (value: unknown, token: string): WirePin | undefined {
  if (!isRecord(value) || typeof value['requestid'] !== 'string' || value['requestid'] === '' || value['requestid'].length > 256) return undefined
  const state = STATUSES.find((name) => name === value['status'])
  const pin = value['pin']
  const cid = isRecord(pin) && typeof pin['cid'] === 'string' ? canonicalCid(pin['cid']) : undefined
  if (state === undefined || cid === undefined) return undefined
  const info = value['info']
  const said = isRecord(info) && typeof info['status_details'] === 'string' ? plainText(info['status_details'], token) : ''
  const name = isRecord(pin) && typeof pin['name'] === 'string' ? pin['name'].slice(0, MAX_NAME) : undefined
  return { requestId: value['requestid'], status: state, cid, name, detail: said === '' ? undefined : said }
}

/** How a success is read: the value in a box (so `undefined` can be a value), or undefined when the body is not what the API sends. `none` is an answer with no body to read. */
type Reader<T> = ((answer: unknown) => { readonly value: T } | undefined) | 'none'

export function createPinWire (options: PinWireOptions): PinWire {
  const { token, base } = options
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  /** One request. A failure is a kind with its fixed words, never the service's text. */
  async function request<T> (method: string, path: string, body: unknown, signal: AbortSignal | undefined, read: Reader<T>, accepted: readonly number[] = [200, 202]): Promise<WireResult<T>> {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json' }
    if (body !== undefined) headers['content-type'] = 'application/json'
    const stop = signal === undefined ? AbortSignal.timeout(timeoutMs) : AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
    let response: Response
    try {
      response = await options.fetch(`${base}${path}`, { method, headers, redirect: 'error', signal: stop, ...(body !== undefined && { body: JSON.stringify(body) }) })
    } catch (error) {
      if (stop.aborted) return failure('timeout')
      return /redirect/iu.test(error instanceof Error ? error.message : '') ? failure('redirect') : failure('network')
    }
    try {
      if (response.status >= 300 && response.status < 400) return failure('redirect')
      if (!accepted.includes(response.status)) return refusal(response.status, await bodyOf(response).catch(() => undefined))
      if (read === 'none') {
        await response.body?.cancel().catch(() => undefined)
        return { ok: true, value: undefined as T }
      }
      const read_ = read(await bodyOf(response))
      return read_ === undefined ? failure('shape') : { ok: true, value: read_.value }
    } catch {
      return stop.aborted ? failure('timeout') : failure('shape')
    }
  }

  const listOf = (answer: unknown): { readonly value: readonly WirePin[] } | undefined => {
    if (!isRecord(answer) || !Array.isArray(answer['results']) || answer['results'].length > MAX_LISTED) return undefined
    const pins = answer['results'].map((item): WirePin | undefined => pinOf(item, token))
    return pins.every((pin) => pin !== undefined) ? { value: pins as WirePin[] } : undefined
  }
  const oneOf = (answer: unknown): { readonly value: WirePin } | undefined => {
    const pin = pinOf(answer, token)
    return pin === undefined ? undefined : { value: pin }
  }

  return {
    check: async (signal) => await request<undefined>('GET', '/pins?limit=1', undefined, signal, (answer) => listOf(answer) === undefined ? undefined : { value: undefined }),
    find: async (cids, signal) => await request('GET', `/pins?cid=${cids.map(encodeURIComponent).join(',')}&status=${STATUSES.join(',')}&limit=100`, undefined, signal, listOf),
    add: async (cid, origins, signal) => await request('POST', '/pins', { cid, ...(origins.length > 0 && { origins }), name: pinNameOf(cid) }, signal, oneOf),
    remove: async (requestId, signal) => await request<undefined>('DELETE', `/pins/${encodeURIComponent(requestId)}`, undefined, signal, 'none', [200, 202, 404])
  }
}
