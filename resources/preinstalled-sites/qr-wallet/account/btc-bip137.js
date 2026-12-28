// A Bitcoin message signed the way wallets have signed them since Bitcoin Core's `signmessage` (BIP-137, payload type `btc-bip137`): the
// device is shown Keystone's `btc-sign-request` (the message, the key's path under its fingerprint, the address, the origin), and answers a
// `btc-signature` with 65 bytes and the key that signed. Keystone's firmware writes the header of a compressed P2PKH signature (31 to 34)
// for every address; BIP-137 says 35 to 38 for a P2SH-P2WPKH address and 39 to 42 for a P2WPKH one, so the host writes the header the address
// asks for, after it has recovered the key from the signature and found it is the key at the path. A Taproot address has no BIP-137
// signature, and the firmware signs only UTF-8 text, so both are refused before the device is asked.

import { CompactSize, concatBytes, sha256 } from '../vendor/bitcoin.js'
import { BtcDataType, BtcSignRequest, BtcSignature, Buffer, CryptoKeypath, PathComponent } from '../vendor/ur.js'
import { messageKey } from './btc-message.js'
import { askDevice } from './device-exchange.js'
import { ORIGIN, checkedSignature, newRequestId } from './eth-request.js'
import { parsePath } from './key-list.js'

export const BTC_BIP137 = 'btc-bip137'
const KINDS = ['pkh', 'sh(wpkh)', 'wpkh']
/** The first header byte of a compressed key's signature, by the kind of address: four values from it, one per recovery id. */
const HEADER_OF_KIND = { pkh: 31, 'sh(wpkh)': 35, wpkh: 39 }
/** What Keystone writes whatever the address. */
const FIRMWARE_HEADER = 31
const SIGNATURE_BYTES = 65
const KEY_BYTES = 33
const MAGIC = new TextEncoder().encode('Bitcoin Signed Message:\n')

const sameBytes = (a, b) => a.length === b.length && a.every((byte, at) => byte === b[at])

/** The digest BIP-137 signs: the double SHA-256 of the length-prefixed magic and the length-prefixed message. */
export function bip137Digest (message) {
  return sha256(sha256(concatBytes(CompactSize.encode(MAGIC.length), MAGIC, CompactSize.encode(message.length), message)))
}

/**
 * The request for the device, or why there is none (`reason` is what the Account answers, `detail` a word for the problem report).
 * @param {{ fingerprint: string, keys: object[] }} account
 * @param {{ scheme: string, path: string, payload: Uint8Array }} request
 * @param {(bytes: Uint8Array) => Uint8Array} [randomBytes]
 */
export function prepareBip137 (account, request, randomBytes) {
  const key = messageKey(account, request, KINDS)
  if (!key.ok) return key
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(key.message)
  } catch {
    return { ok: false, reason: 'unsupported', detail: 'message-encoding' }
  }
  const requestId = newRequestId(randomBytes)
  const item = new BtcSignRequest({
    requestId: Buffer.from(requestId),
    signData: Buffer.from(key.message),
    dataType: BtcDataType.message,
    derivationPaths: [new CryptoKeypath(parsePath(key.path).map(({ index, hardened }) => new PathComponent({ index, hardened })), Buffer.from(account.fingerprint, 'hex'))],
    addresses: [key.address],
    origin: ORIGIN
  })
  return { ok: true, item, requestId, digest: bip137Digest(key.message), kind: key.kind, publicKey: key.publicKey }
}

/**
 * The 65 bytes the browser is given for what a device answered, or why not. The answer must be for this request, name the key at the path,
 * carry a header the firmware or the address's own kind writes, and be a signature of the digest by that key; the header is then the
 * address's own, with the recovery bit that gives the key back.
 * @param {{ requestId: Uint8Array, digest: Uint8Array, kind: string, publicKey: Uint8Array }} prepared
 * @param {Uint8Array} cbor the `btc-signature`
 * @returns {{ ok: true, signature: Uint8Array } | { ok: false, detail: string }}
 */
export function judgeBip137 (prepared, cbor) {
  let answer
  try {
    const read = BtcSignature.fromCBOR(Buffer.from(cbor))
    answer = { id: read.getRequestId(), signature: read.getSignature(), publicKey: read.getPublicKey() }
  } catch {
    return { ok: false, detail: 'answer-unreadable' }
  }
  const { id, signature, publicKey } = answer
  if (!(id instanceof Uint8Array) || !sameBytes(id, prepared.requestId)) return { ok: false, detail: 'answer-request-id' }
  if (!(signature instanceof Uint8Array) || signature.length !== SIGNATURE_BYTES) return { ok: false, detail: 'answer-form' }
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== KEY_BYTES || !sameBytes(publicKey, prepared.publicKey)) return { ok: false, detail: 'answer-key' }
  const own = HEADER_OF_KIND[prepared.kind]
  const header = signature[0]
  if (!(header >= FIRMWARE_HEADER && header <= FIRMWARE_HEADER + 3) && !(header >= own && header <= own + 3)) return { ok: false, detail: 'answer-header' }
  const checked = checkedSignature(signature.subarray(1, 33), signature.subarray(33), prepared.digest, prepared.publicKey)
  if (checked === null) return { ok: false, detail: 'answer-signature' }
  return { ok: true, signature: Uint8Array.from([own + checked[64], ...checked.subarray(0, 64)]) }
}

/**
 * One `btc-bip137` request: `{ ok: true, signature }` of 65 bytes, or a refusal. `unsupported` and `path-not-served` are said before the
 * device is asked; `rejected` is the person's no; every answer the device gives that is not the key's signature of this request is `failed`.
 * @param {{ account: object, request: object, device: import('./device.js').Device, signal?: AbortSignal, fragmentSize?: number, position?: { index: number, count: number }, randomBytes?: (bytes: Uint8Array) => Uint8Array }} job
 * @param {(reason: string, detail: string) => void} [note]
 */
export async function signBip137 ({ account, request, device, signal, fragmentSize, position, randomBytes }, note = () => {}) {
  const refuse = (reason, detail) => {
    note(reason, detail)
    return { ok: false, reason }
  }
  const prepared = prepareBip137(account, request, randomBytes)
  if (!prepared.ok) return refuse(prepared.reason, prepared.detail)
  const answered = await askDevice(device, { item: prepared.item, accept: ['btc-signature'], ...(signal === undefined ? {} : { signal }), ...(fragmentSize === undefined ? {} : { fragmentSize }), ...(position === undefined ? {} : { position }) })
  if (!answered.ok) return refuse(answered.reason, answered.detail)
  const judged = judgeBip137(prepared, answered.cbor)
  return judged.ok ? { ok: true, signature: judged.signature } : refuse('failed', judged.detail)
}

/**
 * What `createOperate` takes for the `btc-bip137` payload type.
 * @param {{ note?: (reason: string, detail: string) => void }} [options]
 */
export function createBip137Handler ({ note } = {}) {
  return Object.freeze({
    handles: (request) => request?.payloadType === BTC_BIP137,
    sign: async (job) => await signBip137(job, note),
    /** The refusal this request would meet before the device is asked, or null. The request id it would write is thrown away. */
    preflight: (job) => {
      const prepared = prepareBip137(job.account, job.request, (bytes) => bytes)
      if (prepared.ok) return null
      note(prepared.reason, prepared.detail)
      return { ok: false, reason: prepared.reason }
    }
  })
}

/** The handler with no problem-report hook, which `createOperate` uses unless it is given another. */
export const bip137Handler = createBip137Handler()
