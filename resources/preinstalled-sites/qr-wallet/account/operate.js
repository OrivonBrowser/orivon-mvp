// `operate` for `createQrAccount`: the one place a signing request meets the device. It keeps the rule that the browser asks one request at a
// time (a second call while one is open is `failed`), hands the request to the handler that knows its payload type, and never ends a wait
// by time: a request is open until the device answers, the person says no, or the browser's signal says the call is over. `operate.many`
// is the same for a call of several requests, which is all or none: each is shown to the device as a code of its own ("2 of 5" in the
// panel), or, for a series the device reads as one (Keystone's swap batch), as one code, which the person may turn into one code at a time
// while it is on show (the same call goes on: the browser confirmed the series once and is not asked again).

import { bip137Handler } from './btc-bip137.js'
import { bip322Handler } from './btc-bip322.js'
import { bitcoinHandler } from './btc-sign.js'
import { SPLIT } from './device.js'
import { createEthBatcher } from './eth-batch.js'
import { ethHandler } from './eth-sign.js'
import { ECDSA } from './key-list.js'

/** The most requests one call of several holds: the browser's own bound (`MAX_BATCH_REQUESTS` of its `src/wallet/account.ts`). */
export const MAX_BATCH_REQUESTS = 8
/**
 * The schemes whose descriptor in `orivon.json` lists `sign-many`: a request of another scheme is `unsupported` in a call of several, as the
 * browser's proxy answers it (a test holds this list equal to the manifest's).
 */
export const SIGN_MANY_SCHEMES = Object.freeze([ECDSA])

const refused = (reason) => ({ ok: false, reason })
/**
 * What the browser is given. A handler's `cancelled` is an end the browser or the page chose, which only the problem report tells from a
 * failure: `cancelled` is no reason ACCOUNT_0_1 has, so the browser's call, whose signal is over, is answered `failed` as it always was.
 */
const toBrowser = (answered) => (answered?.reason === 'cancelled' ? refused('failed') : answered)

/**
 * The one-at-a-time rule as a function: `exclusive(work)` runs `work` when nothing is open and answers `failed` when something is. A
 * call that does something else with the device (several requests in one call) takes the same slot, so the rule holds across them.
 * @returns {(work: () => Promise<object>) => Promise<object>}
 */
export function createExclusive () {
  let open = false
  return async (work) => {
    if (open) return refused('failed')
    open = true
    try {
      return await work()
    } catch {
      return refused('failed')
    } finally {
      open = false
    }
  }
}

/**
 * @typedef {object} Handler one kind of request
 * @property {(request: { payloadType: unknown }) => boolean} handles
 * @property {(job: { account: object, request: object, device: import('./device.js').Device, signal?: AbortSignal, fragmentSize?: number, position?: { index: number, count: number }, randomBytes?: (bytes: Uint8Array) => Uint8Array }) => Promise<object>} sign
 * @property {(job: { account: object, request: object }) => { ok: boolean, reason?: string | undefined } | null} [preflight] the refusal the request would meet before the device is asked, if any: a series is refused whole before its first code is shown
 *
 * @typedef {object} Batcher a way to ask a series as one code
 * @property {(account: object, requests: object[], options: { fragmentSize?: number, randomBytes?: (bytes: Uint8Array) => Uint8Array }) => { ok: true } | { ok: false }} plan whether the device takes these requests as one code, and the code it would be shown
 * @property {(job: object) => Promise<object>} sign the signatures, a refusal, or `{ ok: false, reason: 'split' }` when the person asked for the requests one code at a time (which `many` does, and never gives the browser)
 */

/**
 * @param {{ device: import('./device.js').Device, handlers?: readonly Handler[], batchers?: readonly Batcher[], exclusive?: ReturnType<typeof createExclusive>, fragmentSize?: number, randomBytes?: (bytes: Uint8Array) => Uint8Array }} deps
 * `handlers` are tried in order; a request none of them handles is `unsupported`. `batchers` are tried in order for a call of several.
 * @returns {((context: { signal?: AbortSignal } | undefined, account: object, request: object) => Promise<object>) & { exclusive: ReturnType<typeof createExclusive>, many: (context: { signal?: AbortSignal } | undefined, account: object, requests: object[]) => Promise<object> }}
 * The function also carries the `exclusive` it runs under, and `many`, the call of several requests.
 */
export function createOperate ({ device, handlers = [ethHandler, bitcoinHandler, bip322Handler, bip137Handler], batchers = [createEthBatcher()], exclusive = createExclusive(), fragmentSize, randomBytes }) {
  const options = { ...(fragmentSize === undefined ? {} : { fragmentSize }), ...(randomBytes === undefined ? {} : { randomBytes }) }

  /** A request as a handler is given it, with the handler that takes it; null when it is not bytes or none takes its type. */
  const read = (request) => {
    const payload = ArrayBuffer.isView(request?.payload) ? new Uint8Array(request.payload.buffer, request.payload.byteOffset, request.payload.byteLength) : null
    const handler = payload === null ? undefined : handlers.find((candidate) => candidate.handles(request))
    if (handler === undefined) return null
    const { scheme, path, payloadType, ownIndexes } = request
    return { handler, request: { scheme, path, payloadType, payload, ...(ownIndexes === undefined ? {} : { ownIndexes }) } }
  }

  const operate = async (context, account, request) => toBrowser(await exclusive(async () => {
    const signal = context?.signal
    const found = read(request)
    if (found === null) return refused('unsupported')
    if (signal?.aborted === true) return refused('failed')
    return await found.handler.sign({ account, request: found.request, device, ...(signal === undefined ? {} : { signal }), ...options })
  }))

  const many = async (context, account, requests) => toBrowser(await exclusive(async () => {
    const signal = context?.signal
    if (!Array.isArray(requests) || requests.length === 0 || requests.length > MAX_BATCH_REQUESTS) return refused('failed')
    const found = requests.map(read)
    if (found.some((one) => one === null || !SIGN_MANY_SCHEMES.includes(one.request.scheme))) return refused('unsupported')
    if (signal?.aborted === true) return refused('failed')
    // Nothing is shown to the person until every request is known to be one the device could be asked.
    for (const { handler, request } of found) {
      const stopped = handler.preflight?.({ account, request })
      if (stopped !== undefined && stopped !== null) return refused(typeof stopped.reason === 'string' ? stopped.reason : 'failed')
    }
    const asked = found.map((one) => one.request)
    for (const batcher of batchers) {
      const plan = batcher.plan(account, asked, options)
      if (!plan.ok) continue
      const answered = await batcher.sign({ plan, device, ...(signal === undefined ? {} : { signal }), ...options })
      if (answered?.ok === false && answered.reason === SPLIT) break
      return answered
    }
    const signatures = []
    for (const [at, { handler, request }] of found.entries()) {
      if (signal?.aborted === true) return refused('failed')
      const answered = await handler.sign({ account, request, device, ...(signal === undefined ? {} : { signal }), ...(found.length > 1 ? { position: { index: at + 1, count: found.length } } : {}), ...options })
      if (answered?.ok !== true) return refused(typeof answered?.reason === 'string' ? answered.reason : 'failed')
      signatures.push(answered.signature)
    }
    return { ok: true, signatures }
  }))

  return Object.assign(operate, { exclusive, many })
}
