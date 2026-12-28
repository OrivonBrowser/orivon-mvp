// The public key at a requested path, from the extended public keys a device gave. Only unhardened steps are taken: the keys never
// held a secret, so nothing here can derive a hardened child, and a path no stored key reaches is `path-not-served`.

import { bytesToHex, hexToBytes, HDKey, secp256k1 } from '../vendor/bitcoin.js'
import { ECDSA, SCHNORR, HARDENED, kindOf, parsePath, servedPath, servedUnder } from './key-list.js'

const HEX_KEY = /^0[23][0-9a-f]{64}$/
const HEX_CODE = /^[0-9a-f]{64}$/
const KINDS = ['ethereum', 'pkh', 'sh(wpkh)', 'wpkh', 'tr']

/**
 * What a record of a stored key must be: a path a key can serve under, the compressed point of a curve point, a 32-byte chain code,
 * and the kind its path stands for. A record that is not is refused wherever it is read, not only where it was written.
 * @param {{ path: string, publicKey: string, chainCode: string, kind: string }} key
 */
export function validKey (key) {
  if (typeof key !== 'object' || key === null || typeof key.path !== 'string' || typeof key.publicKey !== 'string' || typeof key.chainCode !== 'string') return false
  if (!servedUnder(ECDSA, key.path) || kindOf(key.path) !== key.kind || !KINDS.includes(key.kind)) return false
  if (!HEX_KEY.test(key.publicKey) || !HEX_CODE.test(key.chainCode)) return false
  try {
    secp256k1.ProjectivePoint.fromHex(key.publicKey)
    return true
  } catch {
    return false
  }
}

/**
 * The extended public key a stored key gives at `path`, a path that is the key's own or goes on from it by unhardened steps, or null
 * when it does not (or when the derivation itself fails).
 * @returns {{ publicKey: Uint8Array, chainCode: Uint8Array } | null}
 */
export function deriveFrom (key, path) {
  const from = parsePath(key.path)
  const to = parsePath(path)
  if (from === null || to === null || to.length < from.length) return null
  if (!from.every((step, at) => step.index === to[at].index && step.hardened === to[at].hardened)) return null
  const tail = to.slice(from.length)
  if (tail.some((step) => step.hardened || step.index >= HARDENED)) return null
  try {
    let node = new HDKey({ publicKey: hexToBytes(key.publicKey), chainCode: hexToBytes(key.chainCode) })
    for (const step of tail) node = node.deriveChild(step.index)
    return { publicKey: node.publicKey, chainCode: node.chainCode }
  } catch {
    return null
  }
}

/**
 * The key of a scheme at a path, from the keys of one account: the compressed 33 bytes for ECDSA and the x-only 32 bytes for Schnorr,
 * which the browser's own Account answers for a path under `m/86'`.
 * @param {{ keys: Array<{ path: string, publicKey: string, chainCode: string, kind: string }> }} account
 * @returns {{ ok: true, publicKey: Uint8Array } | { ok: false, reason: 'unsupported' | 'path-not-served' | 'failed' }}
 */
export function keyAt (account, scheme, path) {
  if (scheme !== ECDSA && scheme !== SCHNORR) return { ok: false, reason: 'unsupported' }
  if (!servedPath(scheme, path)) return { ok: false, reason: 'path-not-served' }
  for (const key of account.keys) {
    if (!validKey(key)) return { ok: false, reason: 'failed' }
    const child = deriveFrom(key, path)
    if (child === null) continue
    return { ok: true, publicKey: scheme === SCHNORR ? child.publicKey.slice(1) : child.publicKey }
  }
  return { ok: false, reason: 'path-not-served' }
}
