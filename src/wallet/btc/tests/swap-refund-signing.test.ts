import { hex } from '@scure/base'
import { RawTx, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../account.js'
import type { CryptoOperation, PlainValue, SigningSource } from '../../crypto.js'
import { BTC_PSBT, BTC_SWAP_REFUND, signBtcPayload } from '../../sign-payloads/btc.js'
import type { BtcSigner } from '../../sign-payloads/btc.js'
import { screenPayload } from '../../policy/sign-screening.js'
import { createBtcCrypto } from '../btc-crypto.js'
import { createBtcDecoder } from '../btc-decoder.js'
import { swapRefundPath } from '../btc-address-lists.js'
import { ECDSA_SCHEME } from '../btc-paths.js'
import { BIP84, BIP86, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt } from './psbt-fixtures.js'
import { LOCKUP, swapFixture, withOrigin } from './swap-fixtures.js'
import type { Origin } from './swap-fixtures.js'

const swap = swapFixture(4)
const source: SigningSource = { accountId: 'main', path: BIP84(0), scheme: ECDSA_SCHEME, address: ownAddress(BIP84(0), 'p2wpkh') }
const home = ownScript(BIP84(0), 'p2wpkh')
const crypto = createBtcCrypto({ publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: async () => null })
const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => privateKeyAt(path), auxRand: new Uint8Array(32) }
const op = (...args: PlainValue[]): CryptoOperation => ({ name: 'signSwapRefund', args })

async function prepared (psbt: Uint8Array, index = swap.index, from: SigningSource = source) {
  const result = await crypto.prepare(op(psbt, index), from)
  if (!result.ok) throw new Error(`refused: ${result.reason}`)
  return result
}

describe('asking for the refund of a swap', () => {
  it('prepares a request for the key of the swap-refund chain, in the refund payload type, over the PSBT as the Crypto read it', async () => {
    const ready = await prepared(swap.refund(home))
    expect(ready.request).toMatchObject({ scheme: ECDSA_SCHEME, path: swapRefundPath('mainnet', 4), payloadType: BTC_SWAP_REFUND, context: { chain: 'bitcoin', network: 'mainnet' } })
  })

  it('refuses a refund that pays any address but the one the call was made for, even one of the same account', async () => {
    for (const other of [ownScript(BIP84(1), 'p2wpkh'), ownScript(BIP84(0, 1), 'p2wpkh'), ownScript("m/86'/0'/0'/0/0", 'p2tr')]) {
      expect(await crypto.prepare(op(swap.refund(other), swap.index), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    }
  })

  it('refuses a PSBT for the leaf of another index, other arguments, and a source that is not an address of the account', async () => {
    expect(await crypto.prepare(op(swap.refund(home), 5), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(op(swap.refund(home)), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(op(swap.refund(home), -1), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(op(swap.refund(home), 1.5), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(op(hex.encode(swap.refund(home)), swap.index), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(op(swap.refund(home), swap.index), { ...source, path: swapRefundPath('mainnet', 4) })).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('says it failed when the Account will not give the key', async () => {
    const silent = createBtcCrypto({ publicKey: async () => null, getTransaction: async () => null })
    expect(await silent.prepare(op(swap.refund(home), swap.index), source)).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the signature of a refund', () => {
  it('is the finished transaction, spending the one outpoint through the leaf at the swap height, paying the one script', async () => {
    const ready = await prepared(swap.refund(home))
    const signed = signBtcPayload(ready.request, signer)
    if (!signed.ok) throw new Error(`refused: ${signed.reason}`)
    const finished = await crypto.finish(op(swap.refund(home), swap.index), ready.carry, signed.signature)
    if (!finished.ok) throw new Error('not finished')
    const { txHex } = finished.result as { txHex: string }
    const decoded = RawTx.decode(hex.decode(txHex))
    expect(decoded.lockTime).toBe(870_123)
    expect(decoded.inputs).toHaveLength(1)
    expect(decoded.inputs[0]?.sequence).toBe(0xfffffffd)
    expect(hex.encode(decoded.inputs[0]?.txid ?? new Uint8Array())).toBe(LOCKUP.txid)
    expect(decoded.outputs).toHaveLength(1)
    expect(hex.encode(decoded.outputs[0]?.script ?? new Uint8Array())).toBe(hex.encode(home))
    expect(decoded.witnesses?.[0]).toHaveLength(3)
  })

  it('is signed only for the swap-refund path: any other path, and a key that is not the leaf\'s, sign nothing', async () => {
    const { request } = await prepared(swap.refund(home))
    for (const path of [BIP84(0), BIP84(4, 1), swapRefundPath('mainnet', 5), swapRefundPath('regtest', 4)]) {
      expect(signBtcPayload({ ...request, path }, signer).ok).toBe(false)
    }
    expect(signBtcPayload({ ...request, path: 'm/84\'/0\'/0\'/2' }, signer)).toEqual({ ok: false, reason: 'path' })
  })

  it('is not asked of an ordinary PSBT payload, which never reaches the refund keys: the key path of an address signs nothing of a script spend', async () => {
    const { request } = await prepared(swap.refund(home))
    expect(signBtcPayload({ ...request, payloadType: BTC_PSBT }, signer)).toEqual({ ok: false, reason: 'path' })
    expect(signBtcPayload({ ...request, payloadType: BTC_PSBT, path: BIP84(0) }, signer)).toEqual({ ok: false, reason: 'unsupported' })
  })

  it('refuses to sign a refund the signer reads differently: a changed time lock, a second output', async () => {
    const { request } = await prepared(swap.refund(home))
    const tx = Transaction.fromPSBT(request.payload, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
    tx.addOutput({ script: ownScript(BIP84(9), 'p2wpkh'), amount: 1_000n })
    expect(signBtcPayload({ ...request, payload: tx.toPSBT(0) }, signer)).toEqual({ ok: false, reason: 'failed' })
    expect(signBtcPayload({ ...request, payload: new Uint8Array([1]) }, signer)).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('what the person is shown', () => {
  it('reads as the taking back of coins a swap holds, with the height it is valid from, and not as a payment', async () => {
    const { request } = await prepared(swap.refund(home))
    const facts = createBtcDecoder({ network: 'mainnet', owns: (script) => hex.encode(script) === hex.encode(home) })(request.payload)
    expect(facts).toMatch(/^Take back 0\.0014\d* BTC that a swap holds for you, through its time lock\./)
    expect(facts).toContain('Not valid before block 870123')
    expect(screenPayload({ payloadType: BTC_SWAP_REFUND, payload: request.payload, origin: 'https://shop.eth', btc: { network: 'mainnet', owns: (script) => hex.encode(script) === hex.encode(home) } }).risk).toBe('medium')
    expect(screenPayload({ payloadType: BTC_SWAP_REFUND, payload: new Uint8Array([1, 2, 3]), origin: 'https://shop.eth' }).risk).toBe('severe')
  })

  it('is not worded as a refund when it pays somebody else', () => {
    const facts = createBtcDecoder({ network: 'mainnet' })(swap.refund(ownScript(BIP84(1), 'p2wpkh')))
    expect(facts).toMatch(/^Send 0\.0014\d* BTC to bc1q/)
  })
})

describe('the address a refund pays is proved by the signer, from its seed', () => {
  const fresh = BIP84(7)
  const refundOf = (script: Uint8Array, origin?: Origin): Uint8Array => origin === undefined ? swap.refund(script) : withOrigin(swap.refund(script), origin)
  const requestOf = (payload: Uint8Array, over: Partial<SignRequest> = {}): SignRequest => ({ scheme: ECDSA_SCHEME, path: swapRefundPath('mainnet', 4), payloadType: BTC_SWAP_REFUND, payload, context: { chain: 'bitcoin', network: 'mainnet' }, ...over })
  const signed = (payload: Uint8Array): ReturnType<typeof signBtcPayload> => signBtcPayload(requestOf(payload), signer)
  const paid = (result: ReturnType<typeof signBtcPayload>): string => {
    if (!result.ok) throw new Error(`refused: ${result.reason}`)
    const tx = Transaction.fromPSBT(result.signature, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
    return hex.encode(tx.getOutput(0).script ?? new Uint8Array())
  }

  it('signs a refund to a fresh address of the seed, named by its path, and to a taproot address of it', () => {
    expect(paid(signed(refundOf(ownScript(fresh, 'p2wpkh'), { path: fresh })))).toBe(hex.encode(ownScript(fresh, 'p2wpkh')))
    expect(paid(signed(refundOf(ownScript(BIP86(3), 'p2tr'), { path: BIP86(3), kind: 'p2tr' })))).toBe(hex.encode(ownScript(BIP86(3), 'p2tr')))
    expect(paid(signed(refundOf(ownScript(BIP84(2, 1), 'p2wpkh'), { path: BIP84(2, 1), fingerprint: MASTER_FINGERPRINT })))).toBe(hex.encode(ownScript(BIP84(2, 1), 'p2wpkh')))
  })

  it('refuses a refund to an address nobody proves to be the seed\'s: none named, a stranger\'s, one under another path, another key named', () => {
    const stranger = new Uint8Array([0, 20, ...new Uint8Array(20).fill(5)])
    const cases: Array<[string, Uint8Array]> = [
      ['no origin at all', refundOf(ownScript(fresh, 'p2wpkh'))],
      ['a stranger\'s script under an own path', refundOf(stranger, { path: fresh })],
      ['an own script under another own path', refundOf(ownScript(fresh, 'p2wpkh'), { path: BIP84(8) })],
      ['an own path with another key named', refundOf(ownScript(fresh, 'p2wpkh'), { path: fresh, named: publicKeyAt(BIP84(8)) })],
      ['an origin of another seed', refundOf(ownScript(fresh, 'p2wpkh'), { path: fresh, fingerprint: MASTER_FINGERPRINT ^ 1 })],
      ['a taproot origin on a native segwit script', refundOf(ownScript(fresh, 'p2wpkh'), { path: BIP86(7), kind: 'p2tr' })]
    ]
    for (const [name, payload] of cases) expect(signed(payload), name).toEqual({ ok: false, reason: 'payee' })
  })

  it('refuses a path that is no address of the seed\'s on this coin, the refund chain itself included', () => {
    const own = ownScript(fresh, 'p2wpkh')
    for (const path of [swapRefundPath('mainnet', 4), BIP84(7, 0, 1), "m/44'/0'/0'/0/7", "m/84'/0'/0'/0", "m/84'/0'/0'/0/7/1", "m/84/0/0/0/7"]) {
      expect(signed(refundOf(own, { path })), path).toEqual({ ok: false, reason: 'payee' })
    }
  })

  it('refuses two origins on the output, even when one of them is right', () => {
    const tx = Transaction.fromPSBT(refundOf(ownScript(fresh, 'p2wpkh'), { path: fresh }), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
    const internal = publicKeyAt(BIP86(7)).subarray(1)
    tx.updateOutput(0, { tapInternalKey: internal, tapBip32Derivation: [[internal, { hashes: [], der: { fingerprint: 0, path: [0x80000056, 0x80000000, 0x80000000, 0, 7] } }]] })
    expect(signed(tx.toPSBT(0))).toEqual({ ok: false, reason: 'payee' })
  })

  it('is asked of the Crypto with a path, which it writes into the output for the signer, and the signer then signs', async () => {
    const own = ownScript(fresh, 'p2wpkh')
    const ready = await crypto.prepare(op(swap.refund(own), swap.index, fresh), source)
    if (!ready.ok) throw new Error(`refused: ${ready.reason}`)
    expect(paid(signBtcPayload(ready.request, signer))).toBe(hex.encode(own))
    const taproot = await crypto.prepare(op(swap.refund(ownScript(BIP86(3), 'p2tr')), swap.index, BIP86(3)), source)
    if (!taproot.ok) throw new Error(`refused: ${taproot.reason}`)
    expect(paid(signBtcPayload(taproot.request, signer))).toBe(hex.encode(ownScript(BIP86(3), 'p2tr')))
  })

  it('is asked of the Crypto without a path for the address the call was made for, and the signer then signs for that one', async () => {
    const ready = await prepared(swap.refund(home))
    expect(paid(signBtcPayload(ready.request, signer))).toBe(hex.encode(home))
  })

  it('is refused by the Crypto for a path whose key does not pay the output, a path of another coin or shape, and a PSBT that already names an origin', async () => {
    const own = ownScript(fresh, 'p2wpkh')
    for (const path of [BIP84(8), BIP84(7, 0, 1), swapRefundPath('mainnet', 4), "m/44'/0'/0'/0/7", 'nonsense', BIP86(7)]) {
      expect(await crypto.prepare(op(swap.refund(own), swap.index, path), source), path).toEqual({ ok: false, reason: 'bad-arguments' })
    }
    expect(await crypto.prepare(op(refundOf(own, { path: fresh }), swap.index, fresh), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(op(swap.refund(ownScript(BIP84(8), 'p2wpkh')), swap.index), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(op(swap.refund(own), swap.index, 7), source)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(op(swap.refund(own), swap.index, fresh, fresh), source)).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('is refused by the Crypto, saying it failed, when the Account will not give the key of the path', async () => {
    const stingy = createBtcCrypto({ publicKey: async (_scheme, path) => path === fresh ? null : publicKeyAt(path), getTransaction: async () => null })
    expect(await stingy.prepare(op(swap.refund(ownScript(fresh, 'p2wpkh')), swap.index, fresh), source)).toEqual({ ok: false, reason: 'failed' })
  })
})
