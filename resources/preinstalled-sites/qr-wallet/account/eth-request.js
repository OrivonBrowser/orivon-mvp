// An Ethereum signing request as the device is shown it, and its answer as the Account believes it. The request is an EIP-4527
// `eth-sign-request` written with the vendored registry; the answer is an `eth-signature` that is held to the key and the digest the
// browser's own payload gives. The device's `v` is never read: Keystone writes it by chain (`recovery + chainId * 2 + 35` for a legacy
// transaction, 0 or 1 for a typed one, 27 or 28 for a message), and a signer that wrote it wrongly signed no worse than one that wrote it
// right, so the recovery bit is found by recovering the signer from the digest. What the browser is given is 65 bytes, r, a low s, and
// that bit, as the browser's own Account gives them.

import { keccak_256 } from '../vendor/eth-digest.js'
import { secp256k1 } from '../vendor/bitcoin.js'
import { Buffer, CryptoKeypath, ETHSignature, EthSignRequest, PathComponent } from '../vendor/ur.js'
import { parsePath } from './key-list.js'

/** What the device shows as the site asking. */
export const ORIGIN = 'Orivon'

const ID_BYTES = 16
const R_BYTES = 32
const S_BYTES = 32
/** r and s, then the `v` the device chose, which is as long as it needs to be: the largest `v` of a 64-bit chain id is nine bytes. */
const MAX_V_BYTES = 32

const sameBytes = (a, b) => a.length === b.length && a.every((byte, at) => byte === b[at])

/** A fresh UUID (version 4) as 16 bytes; `random` takes the bytes to fill, as `crypto.getRandomValues` does. */
export function newRequestId (random = (bytes) => globalThis.crypto.getRandomValues(bytes)) {
  const bytes = random(new Uint8Array(ID_BYTES))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return bytes
}

/** The 20-byte address of a compressed secp256k1 key. */
export function addressOf (publicKey) {
  return keccak_256(secp256k1.ProjectivePoint.fromHex(publicKey).toRawBytes(false).subarray(1)).subarray(12)
}

/**
 * The `eth-sign-request` for a payload read by `readEthPayload`: the bytes to show, their data type, the chain when there is one, the
 * path under the master fingerprint the device gave, the address the path should give, and a request id the answer must repeat.
 * @param {{ fingerprint: string }} account
 * @param {{ path: string, publicKey: Uint8Array, read: { dataType: number, signData: Uint8Array, chainId: number | undefined }, requestId: Uint8Array }} request
 */
export function ethSignRequest (account, { path, publicKey, read, requestId }) {
  const segments = parsePath(path)
  if (segments === null) throw new RangeError('not a derivation path')
  return new EthSignRequest({
    requestId: Buffer.from(requestId),
    signData: Buffer.from(read.signData),
    dataType: read.dataType,
    chainId: read.chainId,
    derivationPath: new CryptoKeypath(segments.map(({ index, hardened }) => new PathComponent({ index, hardened })), Buffer.from(account.fingerprint, 'hex')),
    address: Buffer.from(addressOf(publicKey)),
    origin: ORIGIN
  })
}

/**
 * r and s out of an `eth-signature` item (one of a code, or one of a batch's), or null when it has no request id, answers another request,
 * or holds no 64-to-96-byte signature.
 * @param {{ getRequestId: () => unknown, getSignature: () => unknown }} read
 * @param {Uint8Array} requestId the id of the request that was shown
 * @returns {{ r: Uint8Array, s: Uint8Array } | null}
 */
export function readSignatureItem (read, requestId) {
  try {
    const id = read.getRequestId()
    const signature = read.getSignature()
    if (!(id instanceof Uint8Array) || !sameBytes(id, requestId)) return null
    if (!(signature instanceof Uint8Array) || signature.length < R_BYTES + S_BYTES || signature.length > R_BYTES + S_BYTES + MAX_V_BYTES) return null
    return { r: Uint8Array.from(signature.subarray(0, R_BYTES)), s: Uint8Array.from(signature.subarray(R_BYTES, R_BYTES + S_BYTES)) }
  } catch {
    return null
  }
}

/**
 * r, s and a request id out of an `eth-signature`'s CBOR, or null when it is not one, has no request id, or answers another request.
 * @param {Uint8Array} cbor
 * @param {Uint8Array} requestId the id of the request that was shown
 * @returns {{ r: Uint8Array, s: Uint8Array } | null}
 */
export function readEthSignature (cbor, requestId) {
  try {
    return readSignatureItem(ETHSignature.fromCBOR(cbor), requestId)
  } catch {
    return null
  }
}

/**
 * The 65 bytes the browser is given for r and s over `digest`, or null when they are not a signature of `digest` by `publicKey`. A high s
 * is taken as its low twin (the same signature, with the other recovery bit); the recovery bit is the one that gives `publicKey` back.
 * @param {Uint8Array} r
 * @param {Uint8Array} s
 * @param {Uint8Array} digest 32 bytes
 * @param {Uint8Array} publicKey 33 bytes, the key of the path
 * @returns {Uint8Array | null}
 */
export function checkedSignature (r, s, digest, publicKey) {
  if (digest.length !== 32 || publicKey.length !== 33) return null
  try {
    const parsed = secp256k1.Signature.fromCompact(Uint8Array.from([...r, ...s]))
    const low = parsed.hasHighS() ? parsed.normalizeS() : parsed
    const compact = low.toCompactRawBytes()
    if (!secp256k1.verify(compact, digest, publicKey, { prehash: false, lowS: true })) return null
    for (const recovery of [0, 1]) {
      const found = low.addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(true)
      if (sameBytes(found, publicKey)) return Uint8Array.from([...compact, recovery])
    }
  } catch {
    // A value that is no signature at all (r or s out of range, a key off the curve) is no answer either.
  }
  return null
}
