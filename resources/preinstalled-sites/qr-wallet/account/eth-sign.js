// Signing an Ethereum payload with the device: read the payload, find the key of the path, show the device a request, and give back the
// signature only when it is the one the key makes over the digest the browser's own payload gives. Everything the device says is
// checked here; the browser checks the answer again.

import { askDevice } from './device-exchange.js'
import { ETH_SCHEME, isEthPayloadType, readEthPayload } from './eth-payload.js'
import { checkedSignature, ethSignRequest, newRequestId, readEthSignature } from './eth-request.js'
import { keyAt } from './keys.js'
import { kindOf } from './key-list.js'

const refused = (reason) => ({ ok: false, reason })

/**
 * The key of an Ethereum request's path, from the account's stored keys, or why there is none. An Ethereum payload is signed under
 * `m/44'/60'` only: the device takes no other path for it, and a Bitcoin key is never asked to sign one.
 */
export function ethKey (account, request) {
  if (request.scheme !== ETH_SCHEME) return refused('unsupported')
  if (kindOf(request.path) !== 'ethereum') return refused('path-not-served')
  const key = keyAt(account, request.scheme, request.path)
  return key.ok ? key : refused(key.reason)
}

/**
 * What is said of an Ethereum request before the device is asked, which is the same for one request and for each of a series: the refusal
 * (`unsupported`, `failed`, `path-not-served`) with a word for the problem report, or the payload read and its key.
 * @param {{ account: object, request: { scheme: string, path: string, payloadType: string, payload: Uint8Array } }} job
 * @returns {{ ok: true, read: object, key: { publicKey: Uint8Array } } | { ok: false, reason: string, detail: string }}
 */
function prepareEthereum ({ account, request }) {
  const read = readEthPayload(request.payloadType, request.payload)
  if (!read.ok) return { ok: false, reason: read.reason, detail: 'payload' }
  const key = ethKey(account, request)
  return key.ok ? { ok: true, read, key } : { ok: false, reason: key.reason, detail: 'key' }
}

/**
 * One Ethereum request through the device: `{ ok: true, signature }` of 65 bytes, or a refusal. `unsupported` and `payload-too-large`
 * are said before the device is asked; `rejected` is the person's no; every answer the device gives that is not the key's signature of
 * this request is `failed`. `note(reason, detail)` is told every refusal, for the problem report (it carries nothing secret).
 * @param {{ account: object, request: { scheme: string, path: string, payloadType: string, payload: Uint8Array }, device: import('./device.js').Device, signal?: AbortSignal, fragmentSize?: number, position?: { index: number, count: number }, randomBytes?: (bytes: Uint8Array) => Uint8Array }} job
 * @param {(reason: string, detail: string) => void} [note]
 */
export async function signEthereum ({ account, request, device, signal, fragmentSize, position, randomBytes }, note = () => {}) {
  const refuse = (reason, detail) => {
    note(reason, detail)
    return refused(reason)
  }
  const prepared = prepareEthereum({ account, request })
  if (!prepared.ok) return refuse(prepared.reason, prepared.detail)
  const { read, key } = prepared
  const requestId = newRequestId(randomBytes)
  let item
  try {
    item = ethSignRequest(account, { path: request.path, publicKey: key.publicKey, read, requestId })
  } catch {
    return refuse('failed', 'request-code')
  }
  const answered = await askDevice(device, { item, accept: ['eth-signature'], ...(signal === undefined ? {} : { signal }), ...(fragmentSize === undefined ? {} : { fragmentSize }), ...(position === undefined ? {} : { position }) })
  if (!answered.ok) return refuse(answered.reason, answered.detail)
  const answer = readEthSignature(answered.cbor, requestId)
  if (answer === null) return refuse('failed', 'answer-request-id')
  const signature = checkedSignature(answer.r, answer.s, read.digest, key.publicKey)
  return signature === null ? refuse('failed', 'answer-signature') : { ok: true, signature }
}

/**
 * What `createOperate` takes for the Ethereum payload types.
 * @param {{ note?: (reason: string, detail: string) => void }} [options]
 */
export function createEthHandler ({ note = () => {} } = {}) {
  return Object.freeze({
    handles: (request) => isEthPayloadType(request.payloadType),
    sign: async (job) => await signEthereum(job, note),
    /** The refusal this request would meet before the device is asked, or null: a series is refused whole before its first code is shown. */
    preflight: (job) => {
      const prepared = prepareEthereum(job)
      if (prepared.ok) return null
      note(prepared.reason, prepared.detail)
      return refused(prepared.reason)
    }
  })
}

/** The handler with no problem-report hook, which `createOperate` uses unless it is given another. */
export const ethHandler = createEthHandler()
