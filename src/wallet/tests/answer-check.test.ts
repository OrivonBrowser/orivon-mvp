import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../account.js'
import { answerCheckOf, answerKeysOf, answeredKeysOf } from '../answer-check.js'
import type { AnswerKey } from '../answer-check.js'
import type { Verdict } from '../answer-verdict.js'
import { addressOfKey } from '../eth/tests/vector-rows.js'
import { compressedPublicKey, xOnlyPublicKey } from '../keys/secp256k1.js'
import { signSimple } from '../btc/bip322.js'
import { checkPsbtAnswer } from '../btc/psbt-answer.js'
import { messagePayload } from '../btc/message-frame.js'
import { honest } from '../btc/tests/answer-fixtures.js'
import { BIP84, MASTER_FINGERPRINT, buildPsbt, ownAddress, ownScript, privateKeyAt, publicKeyAt } from '../btc/tests/psbt-fixtures.js'
import { BTC_BIP322, BTC_PAYLOAD_TYPES, BTC_PSBT } from '../sign-payloads/btc.js'
import { ETH_PAYLOAD_TAGS, ethPayload } from '../sign-payloads/eth.js'
import { PAYLOAD_HANDLERS } from '../../packages/wallet/account/handlers.js'
import { PAYLOAD_TYPES } from '../sign-payloads/index.js'
import { encodeNostrEvent } from '../sign-payloads/nostr.js'

const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const OTHER = Uint8Array.from({ length: 32 }, (_unused, at) => at + 90)
const DIGEST = Uint8Array.from({ length: 32 }, (_unused, at) => 255 - at)
const ECDSA = 'secp256k1-ecdsa'
const SCHNORR = 'secp256k1-schnorr'

const keyOf = (key: Uint8Array, scheme: string): AnswerKey => ({ publicKey: scheme === SCHNORR ? xOnlyPublicKey(key) : compressedPublicKey(key), text: addressOfKey(key), pinned: () => undefined })

/** The bytes a check handed on, or null for a refusal. */
const handed = (verdict: Verdict<Uint8Array> | undefined): Uint8Array | null => verdict?.ok === true ? verdict.value : null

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
  it('covers every payload type the wallet signs, the Bitcoin ones among them, and no word that is not one', () => {
    for (const type of PAYLOAD_TYPES) expect(answerCheckOf(type), type).toBeDefined()
    for (const type of BTC_PAYLOAD_TYPES) expect(answerCheckOf(type), type).toBeDefined()
    expect(answerCheckOf('constructor')).toBeUndefined()
    expect(answerCheckOf('made-up')).toBeUndefined()
  })

  it.each(requests)('holds for %s signed by the key it is held to and by no other, and for no changed answer', async (_name, request) => {
    const check = answerCheckOf(request.payloadType)
    if (check === undefined) throw new Error('no check')
    const key = keyOf(KEY, request.scheme)
    const signature = await answerOf(request, KEY)
    expect(handed(await check(request, key, signature))).toEqual(signature)
    expect(handed(await check(request, keyOf(OTHER, request.scheme), signature))).toBeNull()
    expect(handed(await check(request, key, await answerOf(request, OTHER)))).toBeNull()
    expect(handed(await check(request, key, signature.map((byte, at) => at === 5 ? byte ^ 1 : byte)))).toBeNull()
    expect(handed(await check(request, key, new Uint8Array([...signature, 7])))).toBeNull()
    expect(handed(await check(request, key, new Uint8Array(256 * 1024)))).toBeNull()
  })

  it('computes the digest from the request\'s own payload: a message signed under another text or tag, or a Nostr id of another event, is refused', async () => {
    const [eth, nostr] = [requests[0]?.[1], requests[1]?.[1]] as [SignRequest, SignRequest]
    const ethSignature = await answerOf(eth, KEY)
    const ethKey = keyOf(KEY, eth.scheme)
    const check = answerCheckOf('eth-personal-message')
    expect(handed(await check?.({ ...eth, payload: ethPayload('eth-personal-message', new TextEncoder().encode('sign out')) }, ethKey, ethSignature))).toBeNull()
    expect(handed(await check?.({ ...eth, payload: Uint8Array.of(ETH_PAYLOAD_TAGS['eth-transaction'], ...eth.payload.slice(1)) }, ethKey, ethSignature))).toBeNull()
    const other = encodeNostrEvent({ created_at: 1_700_000_000, kind: 1, tags: [], content: 'goodbye' }) ?? new Uint8Array()
    expect(handed(await answerCheckOf('nostr-event')?.({ ...nostr, payload: other }, keyOf(KEY, nostr.scheme), await answerOf(nostr, KEY)))).toBeNull()
  })

  it('refuses a payload that is not a valid one of its type, which an Account should not have signed', async () => {
    const digest = requests[2]?.[1] as SignRequest
    const signature = await answerOf(digest, KEY)
    expect(handed(await answerCheckOf('digest-ecdsa')?.({ ...digest, payload: DIGEST.slice(0, 31) }, keyOf(KEY, digest.scheme), signature))).toBeNull()
    const nostr = requests[1]?.[1] as SignRequest
    expect(handed(await answerCheckOf('nostr-event')?.({ ...nostr, payload: new TextEncoder().encode('{}') }, keyOf(KEY, nostr.scheme), new Uint8Array(64)))).toBeNull()
  })

  it('never throws on an answer that is not bytes or a key that is no key', async () => {
    for (const [, request] of requests) {
      const check = answerCheckOf(request.payloadType)
      expect(handed(await check?.(request, { publicKey: new Uint8Array(), text: '', pinned: () => null }, new Uint8Array(65)))).toBeNull()
      expect(handed(await check?.(request, keyOf(KEY, request.scheme), undefined as never))).toBeNull()
    }
  })
})

describe('the check of a Bitcoin payload type, read through the keys the wallet pinned', () => {
  const pinned = (_scheme: string, path: string): Uint8Array | null => publicKeyAt(path)
  const key: AnswerKey = { publicKey: publicKeyAt(BIP84(0)), text: ownAddress(BIP84(0), 'p2wpkh'), pinned }
  const context = { chain: 'bitcoin', network: 'mainnet' } as const
  const sent = buildPsbt([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(0), kind: 'p2wpkh' }], [{ script: ownScript(BIP84(30), 'p2wpkh'), amount: 90_000n }]).bytes
  const psbtRequest: SignRequest = { scheme: ECDSA, path: BIP84(0), payloadType: BTC_PSBT, payload: sent, context }

  it('hands the Crypto the PSBT with the checked signatures written in, and refuses an answer that changed an output as the Account\'s', async () => {
    const answer = honest(sent)
    const owned = [ownScript(BIP84(0), 'p2wpkh'), ownScript(BIP84(0, 1), 'p2wpkh')]
    const expected = checkPsbtAnswer(sent, owned, answer)
    expect(handed(await answerCheckOf(BTC_PSBT)?.(psbtRequest, key, answer))).toEqual(expected.ok ? expected.psbt : undefined)
    expect(await answerCheckOf(BTC_PSBT)?.(psbtRequest, key, new Uint8Array(80))).toEqual({ ok: false, side: 'answer', reason: 'unreadable' })
  })

  it('is the request\'s fault, and nobody\'s strike, when the wallet pinned no key for the request, and the Account\'s when it was asked and gave none', async () => {
    const answer = honest(sent)
    expect(await answerCheckOf(BTC_PSBT)?.(psbtRequest, { ...key, pinned: () => undefined }, answer)).toEqual({ ok: false, side: 'request', reason: 'key-not-pinned' })
    expect(await answerCheckOf(BTC_PSBT)?.(psbtRequest, { ...key, pinned: () => null }, answer)).toEqual({ ok: false, side: 'answer', reason: 'not-own' })
  })

  it('hands the Crypto the signature of a message when it proves control of the address of the key at the path', async () => {
    const text = new TextEncoder().encode('sign in')
    const request: SignRequest = { scheme: ECDSA, path: BIP84(0), payloadType: BTC_BIP322, payload: messagePayload(ownAddress(BIP84(0), 'p2wpkh'), text), context }
    const signature = signSimple(text, privateKeyAt(BIP84(0)), ownScript(BIP84(0), 'p2wpkh')) as Uint8Array
    expect(handed(await answerCheckOf(BTC_BIP322)?.(request, key, signature))).toEqual(signature)
    expect(await answerCheckOf(BTC_BIP322)?.(request, key, signSimple(text, privateKeyAt(BIP84(1)), ownScript(BIP84(1), 'p2wpkh')) as Uint8Array)).toEqual({ ok: false, side: 'answer', reason: 'signature' })
    expect(await answerCheckOf(BTC_BIP322)?.(request, { ...key, pinned: () => undefined }, signature)).toEqual({ ok: false, side: 'request', reason: 'key-not-pinned' })
  })
})

describe('the keys the check of a request reads, which the wallet asks the Account for before the person is asked', () => {
  const context = { chain: 'bitcoin', network: 'mainnet' } as const

  it('are the keys of the scripts the person owns for a PSBT: the request\'s receive and change key, and the receive key of each index it names', () => {
    const request: SignRequest = { scheme: ECDSA, path: BIP84(2), payloadType: BTC_PSBT, payload: new Uint8Array(), context, ownIndexes: [5, 7] }
    expect(answerKeysOf(request).map(({ path }) => path)).toEqual([BIP84(2), BIP84(2, 1), BIP84(5), BIP84(7)])
    expect(new Set(answerKeysOf(request).map(({ scheme }) => scheme))).toEqual(new Set([ECDSA]))
  })

  it('are the one at the request\'s own path for a message and a refund, and none for a request no Bitcoin path names', () => {
    const message: SignRequest = { scheme: ECDSA, path: BIP84(4), payloadType: BTC_BIP322, payload: new Uint8Array(), context }
    expect(answerKeysOf(message)).toEqual([{ scheme: ECDSA, path: BIP84(4) }])
    expect(answerKeysOf({ ...message, payloadType: 'btc-swap-refund' })).toEqual([{ scheme: ECDSA, path: BIP84(4) }])
    expect(answerKeysOf({ ...message, payloadType: BTC_PSBT, path: 'm/44\'/60\'/0\'/0/0' })).toEqual([])
    expect(answerKeysOf({ ...message, payloadType: BTC_PSBT, ownIndexes: [-1] })).toEqual([])
  })

  it('are none for every other payload type: they are held to the key the call is signed under', () => {
    for (const [, request] of requests) expect(answerKeysOf(request)).toEqual([])
  })
})

describe('the keys a Crypto\'s finish is handed with the answer', () => {
  const context = { chain: 'bitcoin', network: 'mainnet' } as const
  const pinnedAt = (_scheme: string, path: string): Uint8Array | null => publicKeyAt(path)
  const key: AnswerKey = { publicKey: publicKeyAt(BIP84(2)), text: ownAddress(BIP84(2), 'p2wpkh'), pinned: pinnedAt }

  it('are the key the call is signed under, then each pinned key the check reads, once each', () => {
    const request: SignRequest = { scheme: ECDSA, path: BIP84(2), payloadType: BTC_PSBT, payload: new Uint8Array(), context, ownIndexes: [5, 5, 7] }
    const keys = answeredKeysOf(request, key)
    expect(keys.map(({ path }) => path)).toEqual([BIP84(2), BIP84(2, 1), BIP84(5), BIP84(7)])
    expect(keys[0]?.publicKey).toEqual(key.publicKey)
    expect(keys.every(({ scheme }) => scheme === ECDSA)).toBe(true)
  })

  it('leave out a key the wallet never pinned and one the Account gave none of, so a Crypto is told nothing the wallet did not get from the Account', () => {
    const request: SignRequest = { scheme: ECDSA, path: BIP84(2), payloadType: BTC_PSBT, payload: new Uint8Array(), context, ownIndexes: [5, 7] }
    expect(answeredKeysOf(request, { ...key, pinned: () => undefined }).map(({ path }) => path)).toEqual([BIP84(2)])
    expect(answeredKeysOf(request, { ...key, pinned: () => null }).map(({ path }) => path)).toEqual([BIP84(2)])
    expect(answeredKeysOf(request, { ...key, pinned: (_scheme, path) => path === BIP84(5) ? publicKeyAt(path) : undefined }).map(({ path }) => path)).toEqual([BIP84(2), BIP84(5)])
  })

  it('are only the key the call is signed under for a payload type that reads no other key', () => {
    for (const [, request] of requests) expect(answeredKeysOf(request, keyOf(KEY, request.scheme)).map(({ path }) => path)).toEqual([request.path])
  })

  it('are at most the standard\'s bound, and only the request\'s own key when it names more indexes than a request may', () => {
    const request: SignRequest = { scheme: ECDSA, path: BIP84(2), payloadType: BTC_PSBT, payload: new Uint8Array(), context, ownIndexes: Array.from({ length: 200 }, (_unused, at) => at) }
    const keys = answeredKeysOf(request, key)
    expect(keys.length).toBeLessThanOrEqual(64)
    expect(keys.map(({ path }) => path)).toEqual([BIP84(2)])
  })
})
