import { base64, hex } from '@scure/base'
import { schnorr } from '@noble/curves/secp256k1'
import { SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { CryptoOperation, PlainValue, SigningSource } from '../../crypto.js'
import { signBtcPayload } from '../../sign-payloads/btc.js'
import { signSimple, verifySimple } from '../bip322.js'
import { createBtcCrypto } from '../btc-crypto.js'
import { ECDSA_SCHEME } from '../btc-paths.js'
import { messagePayload } from '../message-frame.js'
import { readPsbt } from '../psbt-inspect.js'
import { finishRefund, inspectSwapRefund, refundDigest } from '../swap-refund.js'
import { digestV0, ecdsaOver, edited, honest, keyAt, pubAt, signer, withPartial } from './answer-fixtures.js'
import { BIP84, BIP86, buildPsbt, ownAddress, ownScript, publicKeyAt } from './psbt-fixtures.js'
import { swapFixture } from './swap-fixtures.js'

const crypto = createBtcCrypto({ publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: async () => null })
const source = (path: string, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh'): SigningSource => ({ accountId: 'main', path, scheme: ECDSA_SCHEME, address: ownAddress(path, kind) })
const op = (name: string, ...args: PlainValue[]): CryptoOperation => ({ name, args })
const destination = ownScript(BIP84(30), 'p2wpkh')
const pays = [{ script: destination, amount: 90_000n }]
const spend = (index = 0, over: Record<string, unknown> = {}) => ({ script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(index), kind: 'p2wpkh' as const, ...over })
const taproot = (index = 0) => ({ script: ownScript(BIP86(index), 'p2tr'), amount: 100_000n, path: BIP86(index), kind: 'p2tr' as const })

async function prepared (operation: CryptoOperation, from: SigningSource) {
  const result = await crypto.prepare(operation, from)
  if (!result.ok) throw new Error(`prepare refused: ${result.reason}`)
  return result
}

describe('what prepare keeps for finish', () => {
  it('is, for a transaction, the PSBT it asked to have signed and the scripts the person owns for the request', async () => {
    const built = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(2)))
    expect(ready.carry).toMatchObject({ psbt: ready.request.payload })
    const owned = (ready.carry as { owned: Uint8Array[] }).owned.map((script) => hex.encode(script))
    expect(owned).toEqual([BIP84(2), BIP84(2, 1)].map((path) => hex.encode(ownScript(path, 'p2wpkh'))))
    expect(structuredClone(ready.carry)).toEqual(ready.carry)
  })

  it('names, beside them, the receive script of each index the PSBT spends that the caller was given', async () => {
    const given = createBtcCrypto({ publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: async () => null, ownIndexes: [5, 8] })
    const built = buildPsbt([spend(5), spend(0), spend(9)], pays)
    const ready = await given.prepare(op('signTransaction', built.bytes), source(BIP84(0)))
    if (!ready.ok) throw new Error('prepare refused')
    const owned = (ready.carry as { owned: Uint8Array[] }).owned.map((script) => hex.encode(script))
    expect(owned).toEqual([BIP84(0), BIP84(0, 1), BIP84(5)].map((path) => hex.encode(ownScript(path, 'p2wpkh'))))
  })

  it('is, for a message, the request it made, and for a refund the request and the key its leaf names', async () => {
    const message = await prepared(op('signMessage', 'hello'), source(BIP84(1)))
    expect(message.carry).toEqual(message.request.payload)
    const swap = swapFixture(4)
    const refund = await prepared(op('signSwapRefund', swap.refund(ownScript(BIP84(0), 'p2wpkh')), swap.index), source(BIP84(0)))
    expect(refund.carry).toEqual({ payload: refund.request.payload, refundKey: swap.refundPublic })
  })
})

describe('finish of signTransaction', () => {
  it('gives the same transaction the built-in signer made, for native segwit and for Taproot', async () => {
    for (const [built, path, kind] of [[buildPsbt([spend(0)], pays), BIP84(0), 'p2wpkh'], [buildPsbt([taproot(0)], pays), BIP86(0), 'p2tr']] as const) {
      const ready = await prepared(op('signTransaction', built.bytes), source(path, kind))
      const signed = signBtcPayload(ready.request, signer)
      if (!signed.ok) throw new Error('signing failed')
      const done = await crypto.finish(op('signTransaction', built.bytes), ready.carry, signed.signature)
      if (!done.ok) throw new Error(`refused: ${done.reason}`)
      expect((done.result as { txHex: string }).txHex, kind).toBe(hex.encode(readPsbt(signed.signature)?.extract() ?? new Uint8Array()))
      expect(structuredClone(done.result)).toEqual(done.result)
    }
  })

  it('gives the PSBT and no transaction while an input of another party is unsigned', async () => {
    const built = buildPsbt([spend(0), { script: ownScript(BIP84(500), 'p2wpkh'), amount: 50_000n, proof: true }], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(0)))
    const signed = signBtcPayload(ready.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    const done = await crypto.finish(op('signTransaction', built.bytes), ready.carry, signed.signature)
    expect(done).toMatchObject({ ok: true, result: { txHex: null } })
  })

  it('judges the answer in the Crypto: an answer for another transaction, a signature of the wrong kind and an answer that signed nothing are refused', async () => {
    const built = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(0)))
    const answer = honest(ready.request.payload)
    const refused = { ok: false, reason: 'failed' }
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, edited(answer, (tx) => tx.updateOutput(0, { amount: 95_000n }, true)))).toEqual(refused)
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, ready.request.payload)).toEqual(refused)
    const tx = readPsbt(ready.request.payload)
    if (tx === null) throw new Error('not a PSBT')
    const none = withPartial(ready.request.payload, 0, pubAt(BIP84(0)), ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), SigHash.NONE), keyAt(BIP84(0)), SigHash.NONE))
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, none)).toEqual(refused)
  })

  it('refuses when it has no carry, or one that is not the one prepare makes', async () => {
    const built = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(0)))
    const answer = honest(ready.request.payload)
    const refused = { ok: false, reason: 'failed' }
    for (const carry of [undefined, null, 'psbt', ready.request.payload, { psbt: ready.request.payload }, { owned: [] }, { psbt: ready.request.payload, owned: 'x' }, { psbt: ready.request.payload, owned: [1] }, { psbt: new Uint8Array(4), owned: [] }] as Array<PlainValue | undefined>) {
      expect(await crypto.finish(op('signTransaction', built.bytes), carry, answer)).toEqual(refused)
    }
  })

  it('refuses a signature of an input the carry does not own, whatever the request was', async () => {
    const built = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(0)))
    const answer = honest(ready.request.payload)
    const carry = { ...(ready.carry as { psbt: Uint8Array }), owned: [ownScript(BIP84(1), 'p2wpkh')] }
    expect(await crypto.finish(op('signTransaction', built.bytes), carry, answer)).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('finish of signMessage', () => {
  const from = source(BIP84(4))
  const text = new TextEncoder().encode('Hello World')

  it('answers the base64 of a signature that proves control of the address for the message', async () => {
    const ready = await prepared(op('signMessage', 'Hello World'), from)
    const signed = signBtcPayload(ready.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    const done = await crypto.finish(op('signMessage', 'Hello World'), ready.carry, signed.signature)
    expect(done).toEqual({ ok: true, result: base64.encode(signed.signature) })
    expect(verifySimple(from.address, text, done.ok ? done.result as string : '')).toBe(true)
  })

  it('refuses a signature under another key, of another message, or of another address', async () => {
    const ready = await prepared(op('signMessage', 'Hello World'), from)
    const refused = { ok: false, reason: 'failed' }
    const other = signSimple(text, keyAt(BIP84(5)), ownScript(BIP84(5), 'p2wpkh')) as Uint8Array
    const again = signSimple(new TextEncoder().encode('Hello Worle'), keyAt(BIP84(4)), ownScript(BIP84(4), 'p2wpkh')) as Uint8Array
    const mine = signSimple(text, keyAt(BIP84(4)), ownScript(BIP84(4), 'p2wpkh')) as Uint8Array
    expect(await crypto.finish(op('signMessage', 'Hello World'), ready.carry, other)).toEqual(refused)
    expect(await crypto.finish(op('signMessage', 'Hello World'), ready.carry, again)).toEqual(refused)
    expect((await crypto.finish(op('signMessage', 'Hello World'), ready.carry, mine)).ok).toBe(true)
    const elsewhere = messagePayload(ownAddress(BIP84(5), 'p2wpkh'), text)
    expect(await crypto.finish(op('signMessage', 'Hello World'), elsewhere, mine)).toEqual(refused)
  })

  it('refuses bytes that are not a signature, and a request it cannot read', async () => {
    const ready = await prepared(op('signMessage', 'Hello World'), from)
    const refused = { ok: false, reason: 'failed' }
    expect(await crypto.finish(op('signMessage', 'Hello World'), ready.carry, new Uint8Array(3).fill(7))).toEqual(refused)
    expect(await crypto.finish(op('signMessage', 'Hello World'), ready.carry, new Uint8Array(5000).fill(1))).toEqual(refused)
    const mine = signSimple(text, keyAt(BIP84(4)), ownScript(BIP84(4), 'p2wpkh')) as Uint8Array
    for (const carry of [undefined, null, 'x', new Uint8Array(3), { payload: ready.request.payload }] as Array<PlainValue | undefined>) {
      expect(await crypto.finish(op('signMessage', 'Hello World'), carry, mine)).toEqual(refused)
    }
  })

  it('judges a Taproot message the same way', async () => {
    const taprootFrom = source(BIP86(2), 'p2tr')
    const ready = await prepared(op('signMessage', 'x'), taprootFrom)
    const signed = signBtcPayload(ready.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    expect((await crypto.finish(op('signMessage', 'x'), ready.carry, signed.signature)).ok).toBe(true)
    const other = signSimple(new TextEncoder().encode('x'), keyAt(BIP86(3)), ownScript(BIP86(3), 'p2tr')) as Uint8Array
    expect(await crypto.finish(op('signMessage', 'x'), ready.carry, other)).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('finish of signSwapRefund', () => {
  const swap = swapFixture(4)
  const home = ownScript(BIP84(0), 'p2wpkh')
  const from = source(BIP84(0))
  const refused = { ok: false, reason: 'failed' }

  async function asked () {
    const ready = await prepared(op('signSwapRefund', swap.refund(home), swap.index), from)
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
    const done = await crypto.finish(op('signSwapRefund'), ready.carry, answer)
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
    const plain = await crypto.finish(op('signSwapRefund'), ready.carry, answer)
    expect(await crypto.finish(op('signSwapRefund'), ready.carry, padded)).toEqual(plain)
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
    for (const [at, signature] of wrong.entries()) expect(await crypto.finish(op('signSwapRefund'), ready.carry, withSignature(answer, signature)), String(at)).toEqual(refused)
    const good = schnorr.sign(digest, swap.refundKey, new Uint8Array(32))
    expect((await crypto.finish(op('signSwapRefund'), ready.carry, withSignature(answer, good))).ok).toBe(true)
  })

  it('refuses an answer with no witness, no input, or that is not a PSBT, and a carry that is not the refund\'s', async () => {
    const { ready, answer } = await asked()
    expect(await crypto.finish(op('signSwapRefund'), ready.carry, ready.request.payload)).toEqual(refused)
    expect(await crypto.finish(op('signSwapRefund'), ready.carry, new Uint8Array(30))).toEqual(refused)
    for (const carry of [undefined, null, ready.request.payload, { payload: ready.request.payload }, { payload: ready.request.payload, refundKey: pubAt(BIP84(0)) }, { payload: new Uint8Array(9), refundKey: swap.refundPublic }] as Array<PlainValue | undefined>) {
      expect(await crypto.finish(op('signSwapRefund'), carry, answer)).toEqual(refused)
    }
  })
})
