// The BIP-137 message signature: the signer against Bitcoin Core's own `signmessagewithprivkey` vector and the three header ranges, and the
// wallet's check of an Account's answer. Every digest and address here is computed by `node:crypto` and `@scure/btc-signer`, not by the code under test.
import { createHash } from 'node:crypto'
import { base58check, base64, hex } from '@scure/base'
import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { NETWORK, p2pkh, p2sh, p2wpkh, p2tr, TEST_NETWORK } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../account.js'
import type { Verdict } from '../../answer-verdict.js'
import { answerCheckOf, answerKeysOf } from '../../answer-check.js'
import type { AnswerKey } from '../../answer-check.js'
import { PAYLOAD_HANDLERS } from '../../../packages/wallet/account/handlers.js'
import { BTC_BIP137, BTC_PAYLOAD_TYPES, ECDSA_SCHEME, SCHNORR_SCHEME, signBtcPayload, type BtcSigner } from '../../sign-payloads/btc.js'
import { PAYLOAD_TYPES } from '../../sign-payloads/index.js'
import { bip137Answer } from '../answer-checks.js'
import { messagePayload } from '../message-frame.js'
import type { PinnedKey } from '../own-scripts.js'
import { MASTER_FINGERPRINT, privateKeyAt, publicKeyAt } from './psbt-fixtures.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const context = { chain: 'bitcoin', network: 'mainnet' } as const

/** The digest of Bitcoin Core's `MessageHash`: double SHA-256 of the length-prefixed magic and the length-prefixed message, spelled with `node:crypto`. */
function coreDigest (message: Uint8Array): Uint8Array {
  const sized = (bytes: Uint8Array): Buffer => {
    const length = bytes.length < 0xfd ? Buffer.from([bytes.length]) : Buffer.from([0xfd, bytes.length & 0xff, bytes.length >> 8])
    return Buffer.concat([length, bytes])
  }
  const once = createHash('sha256').update(Buffer.concat([sized(text('Bitcoin Signed Message:\n')), sized(message)])).digest()
  return createHash('sha256').update(once).digest()
}

/** The key a 65-byte BIP-137 signature names for `message`, or null: the way `verifymessage` reads it, header range aside. */
function recovered (message: Uint8Array, signature: Uint8Array): Uint8Array | null {
  const recovery = ((signature[0] ?? 0) - 27) % 4
  try {
    return secp256k1.Signature.fromCompact(signature.slice(1)).addRecoveryBit(recovery).recoverPublicKey(coreDigest(message)).toRawBytes(true)
  } catch {
    return null
  }
}

type Kind = 'p2pkh' | 'p2sh' | 'p2wpkh'
const PURPOSE: Readonly<Record<Kind, number>> = { p2pkh: 44, p2sh: 49, p2wpkh: 84 }
const RANGE: Readonly<Record<Kind, readonly [number, number]>> = { p2pkh: [31, 34], p2sh: [35, 38], p2wpkh: [39, 42] }

/** The address of a compressed key in the shape of `kind`, from the library's own script builders. */
function addressOf (kind: Kind, publicKey: Uint8Array, network = NETWORK): string {
  const paid = kind === 'p2pkh' ? p2pkh(publicKey, network) : kind === 'p2wpkh' ? p2wpkh(publicKey, network) : p2sh(p2wpkh(publicKey, network), network)
  return paid.address ?? ''
}

const pathOf = (kind: Kind, index = 0, coin = 0, chain = 0): string => `m/${String(PURPOSE[kind])}'/${String(coin)}'/0'/${String(chain)}/${String(index)}`

const signer = (): BtcSigner & { handed: Uint8Array[] } => {
  const handed: Uint8Array[] = []
  return { handed, fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => { const key = privateKeyAt(path); if (key.length === 0) return null; handed.push(key); return key } }
}

const MESSAGE = text('Hello World')
const requestFor = (address: string, path: string, over: Partial<SignRequest> = {}): SignRequest => ({ scheme: ECDSA_SCHEME, path, payloadType: BTC_BIP137, payload: messagePayload(address, MESSAGE), context, ...over })

function answerFor (kind: Kind, index = 0, message = MESSAGE): Uint8Array {
  const path = pathOf(kind, index)
  const outcome = signBtcPayload(requestFor(addressOf(kind, publicKeyAt(path)), path, { payload: messagePayload(addressOf(kind, publicKeyAt(path)), message) }), signer())
  if (!outcome.ok) throw new Error(`refused: ${outcome.reason}`)
  return outcome.signature
}

/** Bitcoin Core's functional test `rpc_signmessagewithprivkey.py`: a testnet key, its message, the signature `signmessagewithprivkey` gives and the P2PKH address it verifies for. */
const CORE = {
  wif: 'cUeKHd5orzT3mz8P9pxyREHfsWtVfgsfDjiZZBcjUBAaGk1BTj7N',
  message: 'This is just a test message',
  signature: 'INbVnW4e6PeRmsv2Qgu8NuopvrVjkcxob+sX8OcZG0SALhWybUjzMLPdAsXI46YZGb0KQTRii+wWIQzRpG/U+S0=',
  address: 'mpLQjfK79b7CCV4VMJWEWAj5Mpx8Up5zxB'
}
const coreKey = (): Uint8Array => base58check(sha256).decode(CORE.wif).slice(1, 33)
const corePublicKey = (): Uint8Array => secp256k1.getPublicKey(coreKey(), true)
const coreSigner = (): BtcSigner => ({ fingerprint: 0, privateKeyAt: (path) => (/^m\/(44|49|84)'\/1'\/0'\/0\/0$/.test(path) ? coreKey() : null) })

describe('the BIP-137 payload type', () => {
  it('is one of Bitcoin\'s own, listed once among the types an Account signs, with a handler and a check of the answer', () => {
    expect(BTC_PAYLOAD_TYPES).toContain(BTC_BIP137)
    expect(PAYLOAD_TYPES.filter((type) => type === BTC_BIP137)).toHaveLength(1)
    expect(PAYLOAD_HANDLERS.get(BTC_BIP137)).toBeDefined()
    expect(answerCheckOf(BTC_BIP137)).toBeDefined()
  })
})

describe('signing a message the BIP-137 way', () => {
  it('gives Bitcoin Core\'s signature byte for byte for the P2PKH address of its test key', () => {
    expect(addressOf('p2pkh', corePublicKey(), TEST_NETWORK)).toBe(CORE.address)
    const outcome = signBtcPayload(requestFor(CORE.address, pathOf('p2pkh', 0, 1), { payload: messagePayload(CORE.address, text(CORE.message)) }), coreSigner())
    expect(outcome.ok ? base64.encode(outcome.signature) : outcome).toBe(CORE.signature)
  })

  it('writes the same r and s under the header of each address type, 31 to 34, 35 to 38 and 39 to 42 by the recovery id', () => {
    const core = base64.decode(CORE.signature)
    expect(core[0]).toBe(32)
    for (const [kind, header] of [['p2sh', 36], ['p2wpkh', 40]] as const) {
      const address = addressOf(kind, corePublicKey(), TEST_NETWORK)
      const outcome = signBtcPayload(requestFor(address, pathOf(kind, 0, 1), { payload: messagePayload(address, text(CORE.message)) }), coreSigner())
      if (!outcome.ok) throw new Error(outcome.reason)
      expect(outcome.signature[0], kind).toBe(header)
      expect(hex.encode(outcome.signature.subarray(1)), kind).toBe(hex.encode(core.subarray(1)))
    }
  })

  it.each(['p2pkh', 'p2sh', 'p2wpkh'] as const)('signs for a %s address with the header range of its type, by the key of its path, and the signature recovers that key', (kind) => {
    for (let index = 0; index < 6; index += 1) {
      const answer = answerFor(kind, index)
      const [low, high] = RANGE[kind]
      expect(answer).toHaveLength(65)
      expect(answer[0] ?? 0).toBeGreaterThanOrEqual(low)
      expect(answer[0] ?? 0).toBeLessThanOrEqual(high)
      expect(hex.encode(recovered(MESSAGE, answer) ?? new Uint8Array())).toBe(hex.encode(publicKeyAt(pathOf(kind, index))))
    }
  })

  it('signs a message of any length, and for a testnet address under coin type 1', () => {
    const long = new Uint8Array(300).fill(65)
    expect(hex.encode(recovered(long, answerFor('p2wpkh', 2, long)) ?? new Uint8Array())).toBe(hex.encode(publicKeyAt(pathOf('p2wpkh', 2))))
    const path = pathOf('p2sh', 3, 1, 1)
    const address = addressOf('p2sh', publicKeyAt(path), TEST_NETWORK)
    const outcome = signBtcPayload(requestFor(address, path), signer())
    expect(outcome.ok && hex.encode(recovered(MESSAGE, outcome.signature) ?? new Uint8Array())).toBe(hex.encode(publicKeyAt(path)))
  })

  it('refuses a Taproot address as unsupported, and answers without a key being read', () => {
    const path = "m/86'/0'/0'/0/0"
    const keys = signer()
    const address = p2tr(publicKeyAt(path).subarray(1), undefined, NETWORK).address ?? ''
    expect(signBtcPayload(requestFor(address, path), keys)).toEqual({ ok: false, reason: 'unsupported' })
    expect(signBtcPayload(requestFor(address, path, { scheme: SCHNORR_SCHEME }), keys)).toEqual({ ok: false, reason: 'unsupported' })
    expect(PAYLOAD_HANDLERS.get(BTC_BIP137)?.(requestFor(address, path), keys)).toEqual({ ok: false, reason: 'unsupported' })
    expect(keys.handed).toEqual([])
  })

  it('refuses an address that is not the one of the key at the path, of another type, of another network or no address', () => {
    const own = addressOf('p2wpkh', publicKeyAt(pathOf('p2wpkh', 1)))
    expect(signBtcPayload(requestFor(own, pathOf('p2wpkh', 2)), signer())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(requestFor(addressOf('p2pkh', publicKeyAt(pathOf('p2wpkh', 1))), pathOf('p2wpkh', 1)), signer())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(requestFor(addressOf('p2sh', publicKeyAt(pathOf('p2pkh', 1))), pathOf('p2pkh', 1)), signer())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(requestFor(addressOf('p2wpkh', publicKeyAt(pathOf('p2wpkh', 1)), TEST_NETWORK), pathOf('p2wpkh', 1)), signer())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(requestFor('not an address', pathOf('p2wpkh', 1)), signer())).toEqual({ ok: false, reason: 'unreadable' })
    expect(signBtcPayload(requestFor(own, pathOf('p2wpkh', 1), { payload: text('no frame') }), signer())).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('refuses a path that is not BIP-44, BIP-49 or BIP-84 of one account, a scheme that is not ECDSA, and a key the Account does not hold', () => {
    const address = addressOf('p2wpkh', publicKeyAt(pathOf('p2wpkh', 1)))
    for (const path of ["m/86'/0'/0'/0/1", "m/84'/0'/0'/2/1", "m/84'/0'/0'/0", "m/84'/0'/0/0/1", "m/84'/2'/0'/0/1", "m/84'/0'/0'/0/1/1", 'm/84/0/0/0/1', 'm']) {
      expect(signBtcPayload(requestFor(address, path), signer()), path).toEqual({ ok: false, reason: 'path' })
    }
    expect(signBtcPayload(requestFor(address, pathOf('p2wpkh', 1), { scheme: 'ed25519' }), signer())).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload(requestFor(address, pathOf('p2wpkh', 1)), { fingerprint: 0, privateKeyAt: () => null })).toEqual({ ok: false, reason: 'path' })
  })

  it('zeroes every key it was handed, on a signature and on a refusal', () => {
    const keys = signer()
    signBtcPayload(requestFor(addressOf('p2wpkh', publicKeyAt(pathOf('p2wpkh', 1))), pathOf('p2wpkh', 1)), keys)
    signBtcPayload(requestFor(addressOf('p2wpkh', publicKeyAt(pathOf('p2wpkh', 2))), pathOf('p2wpkh', 1)), keys)
    expect(keys.handed).toHaveLength(2)
    for (const key of keys.handed) expect([...key].every((byte) => byte === 0)).toBe(true)
  })
})

describe('the check of a BIP-137 answer', () => {
  const pinned: PinnedKey = (_scheme, path) => publicKeyAt(path)
  const asked = (kind: Kind, index: number, message = MESSAGE) => ({ scheme: ECDSA_SCHEME, path: pathOf(kind, index), payload: messagePayload(addressOf(kind, publicKeyAt(pathOf(kind, index))), message) })
  /** The bytes the Crypto is handed, or whose fault the refusal is: `answer:` is the Account's, `request:` is nobody's because the request could not be judged. */
  const blamed = (verdict: Verdict<Uint8Array>): string => verdict.ok ? 'accepted' : `${verdict.side}:${verdict.reason}`

  it.each(['p2pkh', 'p2sh', 'p2wpkh'] as const)('gives back the signature of a %s address when the key at the path signed it under the header range of the type', (kind) => {
    const answer = answerFor(kind, 4)
    expect(bip137Answer(asked(kind, 4), pinned, answer)).toEqual({ ok: true, value: answer })
  })

  it('refuses a signature of another key, of another message, and of the key behind another address as the answer\'s fault', () => {
    expect(blamed(bip137Answer(asked('p2wpkh', 4), pinned, answerFor('p2wpkh', 5)))).toBe('answer:signature')
    expect(blamed(bip137Answer(asked('p2wpkh', 4), pinned, answerFor('p2wpkh', 4, text('Hello Worle'))))).toBe('answer:signature')
    expect(blamed(bip137Answer(asked('p2pkh', 4), pinned, answerFor('p2wpkh', 4)))).toBe('answer:signature')
  })

  it('refuses a header outside the range of the address type, though the signature recovers the key under another header', () => {
    for (const kind of ['p2pkh', 'p2sh', 'p2wpkh'] as const) {
      const answer = answerFor(kind, 4)
      const recovery = (answer[0] ?? 0) - RANGE[kind][0]
      for (const other of ['p2pkh', 'p2sh', 'p2wpkh'] as const) {
        if (other === kind) continue
        const moved = Uint8Array.from(answer)
        moved[0] = RANGE[other][0] + recovery
        expect(blamed(bip137Answer(asked(kind, 4), pinned, moved)), `${kind} under ${other}`).toBe('answer:signature')
      }
      for (const header of [0, 26, 27, 30, 43, 255]) expect(blamed(bip137Answer(asked(kind, 4), pinned, Uint8Array.from(answer, (byte, at) => (at === 0 ? header : byte)))), `${kind} header ${String(header)}`).toBe('answer:signature')
    }
  })

  it('refuses a recovery id that names another key, a high S and a signature of another length', () => {
    const answer = answerFor('p2wpkh', 4)
    const otherPoint = Uint8Array.from(answer, (byte, at) => (at === 0 ? RANGE.p2wpkh[0] + ((byte - RANGE.p2wpkh[0]) ^ 1) : byte))
    expect(hex.encode(recovered(MESSAGE, otherPoint) ?? new Uint8Array())).not.toBe(hex.encode(publicKeyAt(pathOf('p2wpkh', 4))))
    expect(blamed(bip137Answer(asked('p2wpkh', 4), pinned, otherPoint))).toBe('answer:signature')
    // The same key signs with the other half of S and the other point: valid for `verifymessage`, which takes either, and refused here. The layout is fixed, so the answer is refused and never rewritten.
    const high = Uint8Array.from(otherPoint)
    high.set(hex.decode((secp256k1.CURVE.n - BigInt(`0x${hex.encode(answer.subarray(33))}`)).toString(16).padStart(64, '0')), 33)
    expect(hex.encode(recovered(MESSAGE, high) ?? new Uint8Array())).toBe(hex.encode(publicKeyAt(pathOf('p2wpkh', 4))))
    expect(blamed(bip137Answer(asked('p2wpkh', 4), pinned, high))).toBe('answer:signature')
    for (const length of [0, 1, 64, 66, 4096]) expect(blamed(bip137Answer(asked('p2wpkh', 4), pinned, new Uint8Array(length).fill(40))), String(length)).toBe('answer:signature')
    expect(blamed(bip137Answer(asked('p2wpkh', 4), pinned, undefined as never))).toBe('answer:signature')
  })

  it('refuses a request for a Taproot address, or for an address that is not the one of the key at the path, as the request\'s fault', () => {
    const answer = answerFor('p2wpkh', 4)
    const taproot = p2tr(publicKeyAt("m/86'/0'/0'/0/0").subarray(1), undefined, NETWORK).address ?? ''
    expect(blamed(bip137Answer({ scheme: ECDSA_SCHEME, path: "m/86'/0'/0'/0/0", payload: messagePayload(taproot, MESSAGE) }, pinned, answer))).toBe('request:request-unsupported')
    expect(blamed(bip137Answer({ ...asked('p2wpkh', 4), payload: messagePayload(addressOf('p2wpkh', publicKeyAt(pathOf('p2wpkh', 5))), MESSAGE) }, pinned, answer))).toBe('request:address-not-key')
    expect(blamed(bip137Answer({ ...asked('p2wpkh', 4), payload: new TextEncoder().encode('not an address\nHello') }, pinned, answer))).toBe('request:request-unreadable')
    expect(blamed(bip137Answer({ ...asked('p2wpkh', 4), path: "m/84'/0'/0'/2/1" }, pinned, answer))).toBe('request:request-path')
  })

  it('refuses as the request\'s fault when the key at the path was never pinned or the Account gave none, whatever it answered', () => {
    const answer = answerFor('p2wpkh', 4)
    expect(blamed(bip137Answer(asked('p2wpkh', 4), () => undefined, answer))).toBe('request:key-not-pinned')
    expect(blamed(bip137Answer(asked('p2wpkh', 4), () => null, answer))).toBe('request:key-not-given')
  })

  it('is the check the wallet runs on an answer to the type, whoever the Crypto is, over the keys it pinned', async () => {
    const answer = answerFor('p2sh', 4)
    const key: AnswerKey = { publicKey: publicKeyAt(pathOf('p2sh', 4)), text: '', pinned }
    const request: SignRequest = { ...asked('p2sh', 4), payloadType: BTC_BIP137, context }
    expect(await answerCheckOf(BTC_BIP137)?.(request, key, answer)).toEqual({ ok: true, value: answer })
    expect(blamed(await answerCheckOf(BTC_BIP137)?.(request, key, answerFor('p2sh', 5)) as Verdict<Uint8Array>)).toBe('answer:signature')
    expect(blamed(await answerCheckOf(BTC_BIP137)?.(request, { ...key, pinned: () => null }, answer) as Verdict<Uint8Array>)).toBe('request:key-not-given')
    expect(answerKeysOf({ ...request })).toEqual([{ scheme: ECDSA_SCHEME, path: pathOf('p2sh', 4) }])
  })
})
