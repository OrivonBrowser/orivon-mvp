// Signing 32 bytes that nobody decoded. It exists for a Crypto of a code this build does not know, whose own module
// reads the payload; under any path a built-in list serves it is refused, so a digest cannot stand in for a payload the
// built-in decoders would have shown the person.
import { concatBytes } from '@noble/hashes/utils.js'
import type { SignRequest } from '../../../wallet/account.js'
import { BTC_RESERVED_KEYS } from '../btc/btc-paths.js'
import { DIGEST_BYTES, DIGEST_ECDSA, DIGEST_ECDSA_SCHEME, DIGEST_SCHNORR, DIGEST_SCHNORR_SCHEME } from '../../../wallet/digest-check.js'
import { keyListMatches, parsePath } from '../../../wallet/key-list.js'
import { signEcdsa, signSchnorr } from '../keys/secp256k1.js'
import type { HandlerOutcome, SigningKeys } from './signing-keys.js'

/** The first segments of every path a built-in Crypto's address list derives from: Ethereum, Nostr, BIP-84 and BIP-86. Bitcoin's held-back accounts are added by `underBuiltInPath`. */
const BUILT_IN_PREFIXES: readonly (readonly number[])[] = [[44, 60], [44, 1237], [84], [86]]

/** Whether `path` is under a path a built-in list serves or a subtree Bitcoin holds back. A path that is not one of the grammar counts as under one, so it is refused too. */
export function underBuiltInPath (path: string): boolean {
  const segments = parsePath(path)
  if (segments === null) return true
  return BUILT_IN_PREFIXES.some((prefix) => prefix.every((index, at) => segments[at]?.hardened === true && segments[at]?.index === index)) || keyListMatches(BTC_RESERVED_KEYS, path)
}

/**
 * The signature over the 32 bytes of the payload: ECDSA gives 65 bytes (r, s, then the recovery id), Schnorr gives 64.
 * The key is derived only after the scheme, the payload's size and the path have passed.
 */
export function signDigestPayload (request: SignRequest, keys: SigningKeys): HandlerOutcome {
  const ecdsa = request.payloadType === DIGEST_ECDSA
  if (!ecdsa && request.payloadType !== DIGEST_SCHNORR) return { ok: false, reason: 'unsupported' }
  if (request.scheme !== (ecdsa ? DIGEST_ECDSA_SCHEME : DIGEST_SCHNORR_SCHEME)) return { ok: false, reason: 'unsupported' }
  if (request.payload.length !== DIGEST_BYTES) return { ok: false, reason: 'failed', detail: 'not-a-digest' }
  if (underBuiltInPath(request.path)) return { ok: false, reason: 'path-not-served', detail: 'built-in-path' }
  const key = keys.privateKeyAt(request.path)
  if (key === null) return { ok: false, reason: 'path-not-served' }
  try {
    if (!ecdsa) return { ok: true, signature: signSchnorr(request.payload, key) }
    const signature = signEcdsa(request.payload, key)
    return { ok: true, signature: concatBytes(signature.compact, Uint8Array.of(signature.recovery)) }
  } finally {
    key.fill(0)
  }
}
