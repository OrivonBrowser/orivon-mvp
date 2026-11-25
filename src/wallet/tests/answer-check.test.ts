import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../account.js'
import { answerCheckOf } from '../answer-check.js'
import type { AnswerKey } from '../answer-check.js'
import { addressOfKey } from '../eth/tests/vector-rows.js'
import { compressedPublicKey, xOnlyPublicKey } from '../keys/secp256k1.js'
import { MASTER_FINGERPRINT } from '../btc/tests/psbt-fixtures.js'
import { BTC_PAYLOAD_TYPES } from '../sign-payloads/btc.js'
import { ethPayload } from '../sign-payloads/eth.js'
import { PAYLOAD_HANDLERS } from '../sign-payloads/handlers.js'
import { PAYLOAD_TYPES } from '../sign-payloads/index.js'
import { encodeNostrEvent } from '../sign-payloads/nostr.js'

const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const OTHER = Uint8Array.from({ length: 32 }, (_unused, at) => at + 90)
const DIGEST = Uint8Array.from({ length: 32 }, (_unused, at) => 255 - at)
const ECDSA = 'secp256k1-ecdsa'
const SCHNORR = 'secp256k1-schnorr'

const keyOf = (key: Uint8Array, scheme: string): AnswerKey => ({ publicKey: scheme === SCHNORR ? xOnlyPublicKey(key) : compressedPublicKey(key), text: addressOfKey(key) })

async function answerOf (request: SignRequest, key: Uint8Array): Promise<Uint8Array> {
  const outcome = await PAYLOAD_HANDLERS.get(request.payloadType)?.(request, { fingerprint: MASTER_FINGERPRINT, privateKeyAt: () => key.slice() })
  if (outcome === undefined || !outcome.ok) throw new Error(`could not sign ${request.payloadType}`)
  return outcome.signature
}

const requests: ReadonlyArray<readonly [string, SignRequest]> = [
  ['an Ethereum personal message', { scheme: ECDSA, path: 'm/44\'/60\'/0\'/0/0', payloadType: 'eth-personal-message', payload: ethPayload('eth-personal-message', new TextEncoder().encode('sign in')), context: {} }],
  ['a Nostr event', { scheme: SCHNORR, path: 'm/44\'/1237\'/0\'/0/0', payloadType: 'nostr-event', payload: encodeNostrEvent({ created_at: 1_700_000_000, kind: 1, tags: [], content: 'hello' }) ?? new Uint8Array(), context: {} }],
  ['a digest signed with ECDSA', { scheme: ECDSA, path: 'm/9\'/0\'/0\'', payloadType: 'digest-ecdsa', payload: DIGEST, context: {} }],
  ['a digest signed with Schnorr', { scheme: SCHNORR, path: 'm/9\'/0\'/0\'', payloadType: 'digest-schnorr', payload: DIGEST, context: {} }]
]

describe('the check of an Account\'s answer, by payload type', () => {
  it('covers every payload type the wallet signs but the Bitcoin ones, which the build\'s own Bitcoin Crypto judges', () => {
    for (const type of PAYLOAD_TYPES) {
      expect(answerCheckOf(type) === undefined, type).toBe(BTC_PAYLOAD_TYPES.includes(type))
    }
    expect(answerCheckOf('constructor')).toBeUndefined()
    expect(answerCheckOf('made-up')).toBeUndefined()
  })

  it.each(requests)('holds for %s signed by the key it is held to and by no other, and for no changed answer', async (_name, request) => {
    const check = answerCheckOf(request.payloadType)
    if (check === undefined) throw new Error('no check')
    const key = keyOf(KEY, request.scheme)
    const signature = await answerOf(request, KEY)
    expect(await check(request, key, signature)).toBe(true)
    expect(await check(request, keyOf(OTHER, request.scheme), signature)).toBe(false)
    expect(await check(request, key, await answerOf(request, OTHER))).toBe(false)
    expect(await check(request, key, signature.map((byte, at) => at === 5 ? byte ^ 1 : byte))).toBe(false)
    expect(await check(request, key, new Uint8Array([...signature, 7]))).toBe(false)
    expect(await check(request, key, new Uint8Array(256 * 1024))).toBe(false)
  })

  it('never throws on an answer that is not bytes or a key that is no key', async () => {
    for (const [, request] of requests) {
      const check = answerCheckOf(request.payloadType)
      expect(await check?.(request, { publicKey: new Uint8Array(), text: '' }, new Uint8Array(65))).toBe(false)
      expect(await check?.(request, keyOf(KEY, request.scheme), undefined as never)).toBe(false)
    }
  })
})
