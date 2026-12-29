import { hex } from '@scure/base'
import { schnorr } from '@noble/curves/secp256k1'
import { describe, expect, it } from 'vitest'
import type { CryptoOperation, PlainValue, SigningSource } from '../../../../wallet/crypto.js'
import { signBtcPayload } from '../../sign-payloads/btc.js'
import { ECDSA_SCHEME } from '../btc-paths.js'
import { readPsbt } from '../psbt-inspect.js'
import { createSwapRefundCrypto } from '../swap-refund-call.js'
import { finishRefund, inspectSwapRefund, refundDigest } from '../swap-refund.js'
import { edited, keyAt, pubAt, signer } from './answer-fixtures.js'
import { BIP84, ownAddress, ownScript, publicKeyAt } from './psbt-fixtures.js'
import { swapFixture } from './swap-fixtures.js'

const crypto = createSwapRefundCrypto({ publicKey: async (_scheme, path) => publicKeyAt(path) })
const source = (path: string): SigningSource => ({ accountId: 'main', path, scheme: ECDSA_SCHEME, address: ownAddress(path, 'p2wpkh') })
const op = (name: string, ...args: PlainValue[]): CryptoOperation => ({ name, args })

async function prepared (operation: CryptoOperation, from: SigningSource) {
  const result = await crypto.prepare(operation, from)
  if (!result.ok) throw new Error(`prepare refused: ${result.reason}`)
  return result
}

describe('what the refund call keeps for finish', () => {
  it('is the request it made and the key its leaf names', async () => {
    const swap = swapFixture(4)
    const refund = await prepared(op('signLeafSpend', swap.refund(ownScript(BIP84(0), 'p2wpkh')), swap.index), source(BIP84(0)))
    expect(refund.carry).toEqual({ payload: refund.request.payload, refundKey: swap.refundPublic })
    expect(structuredClone(refund.carry)).toEqual(refund.carry)
  })

  it('makes no other request: a message or a transaction is a Crypto\'s, and a call with no refund to make refuses', async () => {
    expect(await crypto.prepare(op('signMessage', 'hello'), source(BIP84(0)))).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await crypto.prepare(op('signTransaction', new Uint8Array(40)), source(BIP84(0)))).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await crypto.finish(op('signMessage'), undefined, new Uint8Array(3).fill(7))).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await crypto.finish(op('signLeafSpend'), undefined, new Uint8Array())).toEqual({ ok: false, reason: 'failed' })
  })

  it('carries no index of the caller into the request it makes', async () => {
    const swap = swapFixture(4)
    const refund = await prepared(op('signLeafSpend', swap.refund(ownScript(BIP84(0), 'p2wpkh')), swap.index), source(BIP84(0)))
    expect(refund.request).not.toHaveProperty('ownIndexes')
  })
})

describe('finish of the refund', () => {
  const swap = swapFixture(4)
  const home = ownScript(BIP84(0), 'p2wpkh')
  const from = source(BIP84(0))
  const refused = { ok: false, reason: 'failed' }

  async function asked () {
    const ready = await prepared(op('signLeafSpend', swap.refund(home), swap.index), from)
    const signed = signBtcPayload(ready.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    return { ready, answer: signed.signature }
  }
  /** The answer PSBT with the first item of its witness replaced. */
  const withSignature = (answer: Uint8Array, signature: Uint8Array): Uint8Array => edited(answer, (tx) => {
    const witness = tx.getInput(0).finalScriptWitness ?? []
    tx.updateInput(0, { finalScriptWitness: [signature, ...witness.slice(1)] }, true)
  })

  it('answers what finishRefund makes of the signature the answer holds, and the transaction that carries', async () => {
    const { ready, answer } = await asked()
    const done = await crypto.finish(op('signLeafSpend'), ready.carry, answer)
    if (!done.ok) throw new Error(`refused: ${done.reason}`)
    const signature = readPsbt(answer)?.getInput(0).finalScriptWitness?.[0] as Uint8Array
    const read = inspectSwapRefund(ready.request.payload, swap.refundPublic)
    if (!read.ok) throw new Error('not a refund')
    const result = done.result as { psbt: Uint8Array, txHex: string }
    expect(hex.encode(result.psbt)).toBe(hex.encode(finishRefund(read, signature)))
    expect(result.txHex).toBe(hex.encode(readPsbt(answer)?.extract() ?? new Uint8Array()))
  })

  it('answers the refund of the carry whatever else the answer holds', async () => {
    const { ready, answer } = await asked()
    const padded = edited(answer, (tx) => tx.updateInput(0, { unknown: [[{ type: 0xf1, key: Uint8Array.of(1) }, Uint8Array.of(9)]] }, true))
    const plain = await crypto.finish(op('signLeafSpend'), ready.carry, answer)
    expect(await crypto.finish(op('signLeafSpend'), ready.carry, padded)).toEqual(plain)
  })

  it('refuses a signature that is not the leaf key\'s over the refund: wrong bytes, another key, another digest, another length', async () => {
    const { ready, answer } = await asked()
    const read = inspectSwapRefund(ready.request.payload, swap.refundPublic)
    if (!read.ok) throw new Error('not a refund')
    const digest = refundDigest(read)
    const wrong: Uint8Array[] = [
      new Uint8Array(64),
      schnorr.sign(digest, keyAt(BIP84(0)), new Uint8Array(32)),
      schnorr.sign(new Uint8Array(32).fill(1), swap.refundKey, new Uint8Array(32)),
      schnorr.sign(digest, swap.refundKey, new Uint8Array(32)).slice(0, 63),
      Uint8Array.of(...schnorr.sign(digest, swap.refundKey, new Uint8Array(32)), 0x01),
      new Uint8Array()
    ]
    for (const [at, signature] of wrong.entries()) expect(await crypto.finish(op('signLeafSpend'), ready.carry, withSignature(answer, signature)), String(at)).toEqual(refused)
    const good = schnorr.sign(digest, swap.refundKey, new Uint8Array(32))
    expect((await crypto.finish(op('signLeafSpend'), ready.carry, withSignature(answer, good))).ok).toBe(true)
  })

  it('refuses an answer with no witness, no input, or that is not a PSBT, and a carry that is not the refund\'s', async () => {
    const { ready, answer } = await asked()
    expect(await crypto.finish(op('signLeafSpend'), ready.carry, ready.request.payload)).toEqual(refused)
    expect(await crypto.finish(op('signLeafSpend'), ready.carry, new Uint8Array(30))).toEqual(refused)
    for (const carry of [undefined, null, ready.request.payload, { payload: ready.request.payload }, { payload: ready.request.payload, refundKey: pubAt(BIP84(0)) }, { payload: new Uint8Array(9), refundKey: swap.refundPublic }] as Array<PlainValue | undefined>) {
      expect(await crypto.finish(op('signLeafSpend'), carry, answer)).toEqual(refused)
    }
  })
})
