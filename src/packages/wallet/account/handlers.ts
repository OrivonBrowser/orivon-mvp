// The one table from a payload type to the code that checks it, hashes it and signs it. An Account signs a payload
// type that has a handler here and refuses every other; `index.ts` lists the same words.
import type { SignRequest } from '../../../wallet/account.js'
import { signSchnorr, xOnlyPublicKey } from '../../../wallet/keys/secp256k1.js'
import { BTC_BIP137, BTC_BIP322, BTC_PSBT, BTC_SWAP_REFUND, signBtcPayload } from '../../../wallet/sign-payloads/btc.js'
import { DIGEST_ECDSA, DIGEST_SCHNORR } from '../../../wallet/digest-check.js'
import { signDigestPayload } from '../../../wallet/sign-payloads/digest.js'
import { ETH_PAYLOAD_TYPES, ETH_SCHEME } from '../../../wallet/sign-payloads/eth.js'
import { signEthPayload } from '../../../wallet/sign-payloads/eth-sign.js'
import { NOSTR_EVENT, nostrEventDigest } from '../../../wallet/sign-payloads/nostr.js'
import type { HandlerOutcome, PayloadHandler, SigningKeys } from '../../../wallet/sign-payloads/signing-keys.js'

const NOSTR_SCHEME = 'secp256k1-schnorr'

async function signNostrEvent (request: SignRequest, keys: SigningKeys): Promise<HandlerOutcome> {
  if (request.scheme !== NOSTR_SCHEME) return { ok: false, reason: 'unsupported' }
  const key = keys.privateKeyAt(request.path)
  if (key === null) return { ok: false, reason: 'path-not-served' }
  try {
    const digest = await nostrEventDigest(request.payload, xOnlyPublicKey(key))
    return digest === null ? { ok: false, reason: 'failed', detail: 'not-an-event' } : { ok: true, signature: signSchnorr(digest, key) }
  } finally {
    key.fill(0)
  }
}

function signEth (request: SignRequest, keys: SigningKeys): HandlerOutcome {
  if (request.scheme !== ETH_SCHEME) return { ok: false, reason: 'unsupported' }
  const key = keys.privateKeyAt(request.path)
  if (key === null) return { ok: false, reason: 'path-not-served' }
  try {
    const signature = signEthPayload(request.payloadType, request.payload, key)
    return signature === null ? { ok: false, reason: 'failed', detail: 'unreadable' } : { ok: true, signature }
  } finally {
    key.fill(0)
  }
}

function signBtc (request: SignRequest, keys: SigningKeys): HandlerOutcome {
  const outcome = signBtcPayload(request, keys)
  if (outcome.ok) return outcome
  if (outcome.reason === 'unsupported') return { ok: false, reason: 'unsupported' }
  if (outcome.reason === 'path') return { ok: false, reason: 'path-not-served' }
  return { ok: false, reason: 'failed', detail: outcome.reason }
}

const entries: Array<readonly [string, PayloadHandler]> = [
  [NOSTR_EVENT, signNostrEvent],
  ...ETH_PAYLOAD_TYPES.map((type): readonly [string, PayloadHandler] => [type, signEth]),
  [BTC_PSBT, signBtc],
  [BTC_BIP322, signBtc],
  [BTC_BIP137, signBtc],
  [BTC_SWAP_REFUND, signBtc],
  [DIGEST_ECDSA, signDigestPayload],
  [DIGEST_SCHNORR, signDigestPayload]
]

/** A map, so a payload type named `constructor` finds nothing. */
export const PAYLOAD_HANDLERS: ReadonlyMap<string, PayloadHandler> = new Map(entries)
