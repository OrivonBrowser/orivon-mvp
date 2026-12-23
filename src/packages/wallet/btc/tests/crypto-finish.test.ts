import { base64, hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { AnsweredKey, CryptoOperation, PlainValue, SigningSource } from '../../../../wallet/crypto.js'
import { signBtcPayload } from '../../../../wallet/sign-payloads/btc.js'
import { signSimple, verifySimple } from '../../../../wallet/btc/bip322.js'
import { createBtcCrypto } from '../crypto.js'
import { ECDSA_SCHEME, SCHNORR_SCHEME } from '../../../../wallet/btc/btc-paths.js'
import { messagePayload } from '../../../../wallet/btc/message-frame.js'
import { readPsbt } from '../../../../wallet/btc/psbt-inspect.js'
import { digestV0, ecdsaOver, edited, honest, keyAt, pubAt, signer, withPartial } from '../../../../wallet/btc/tests/answer-fixtures.js'
import { BIP84, BIP86, buildPsbt, ownAddress, ownScript, publicKeyAt } from '../../../../wallet/btc/tests/psbt-fixtures.js'

const crypto = createBtcCrypto({ getTransaction: async () => null })
const source = (path: string, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh'): SigningSource => ({ accountId: 'main', path, scheme: ECDSA_SCHEME, address: ownAddress(path, kind) })
const op = (name: string, ...args: PlainValue[]): CryptoOperation => ({ name, args })
const destination = ownScript(BIP84(30), 'p2wpkh')
const pays = [{ script: destination, amount: 90_000n }]
const spend = (index = 0, over: Record<string, unknown> = {}) => ({ script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(index), kind: 'p2wpkh' as const, ...over })
const taproot = (index = 0) => ({ script: ownScript(BIP86(index), 'p2tr'), amount: 100_000n, path: BIP86(index), kind: 'p2tr' as const })

/** The keys the wallet pins for a request at `path` and hands the Crypto with the answer: the request's own key and its change key. */
const keysAt = (path: string, change = path.replace(/\/0\/(\d+)$/, '/1/$1')): AnsweredKey[] => [path, change].map((at) => ({ scheme: ECDSA_SCHEME, path: at, publicKey: publicKeyAt(at) }))

async function prepared (operation: CryptoOperation, from: SigningSource) {
  const result = await crypto.prepare(operation, from)
  if (!result.ok) throw new Error(`prepare refused: ${result.reason}`)
  return result
}

describe('what prepare keeps for finish', () => {
  it('is, for a transaction, the PSBT it asked to have signed and nothing else: the scripts the person owns come from the keys the wallet pins, at finish', async () => {
    const built = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(2)))
    expect(ready.carry).toEqual({ psbt: ready.request.payload })
    expect(structuredClone(ready.carry)).toEqual(ready.carry)
  })

  it('is, for a message, the request it made', async () => {
    const message = await prepared(op('signMessage', 'hello'), source(BIP84(1)))
    expect(message.carry).toEqual(message.request.payload)
  })
})

describe('finish of signTransaction', () => {
  it('gives the same transaction the built-in signer made, for native segwit and for Taproot', async () => {
    for (const [built, path, kind] of [[buildPsbt([spend(0)], pays), BIP84(0), 'p2wpkh'], [buildPsbt([taproot(0)], pays), BIP86(0), 'p2tr']] as const) {
      const ready = await prepared(op('signTransaction', built.bytes), source(path, kind))
      const signed = signBtcPayload(ready.request, signer)
      if (!signed.ok) throw new Error('signing failed')
      const keys = keysAt(path).map((key) => kind === 'p2tr' ? { ...key, scheme: SCHNORR_SCHEME } : key)
      const done = await crypto.finish(op('signTransaction', built.bytes), ready.carry, signed.signature, keys)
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
    const done = await crypto.finish(op('signTransaction', built.bytes), ready.carry, signed.signature, keysAt(BIP84(0)))
    expect(done).toMatchObject({ ok: true, result: { txHex: null } })
  })

  it('judges the answer in the Crypto: an answer for another transaction, a signature of the wrong kind and an answer that signed nothing are refused', async () => {
    const built = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(0)))
    const keys = keysAt(BIP84(0))
    const answer = honest(ready.request.payload)
    const refused = { ok: false, reason: 'bad-signature' }
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, edited(answer, (tx) => tx.updateOutput(0, { amount: 95_000n }, true)), keys)).toEqual(refused)
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, ready.request.payload, keys)).toEqual(refused)
    const tx = readPsbt(ready.request.payload)
    if (tx === null) throw new Error('not a PSBT')
    const none = withPartial(ready.request.payload, 0, pubAt(BIP84(0)), ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), SigHash.NONE), keyAt(BIP84(0)), SigHash.NONE))
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, none, keys)).toEqual(refused)
  })

  const other = ownScript(BIP84(31), 'p2wpkh')
  const second = spend(0, { amount: 100_001n })
  it.each([
    ['an output of another amount', [spend(0)], [{ script: destination, amount: 90_001n }]],
    ['another payee', [spend(0)], [{ script: other, amount: 90_000n }]],
    ['one more output', [spend(0)], [...pays, { script: destination, amount: 1_000n }]],
    ['another coin in the place of the one asked', [second], pays],
    ['one more coin', [spend(0), second], pays]
  ])('refuses the signature of a transaction with %s than the one asked', async (_name, inputs, outputs) => {
    const asked = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', asked.bytes), source(BIP84(0)))
    const signed = await prepared(op('signTransaction', buildPsbt(inputs, outputs).bytes), source(BIP84(0)))
    const answer = signBtcPayload(signed.request, signer)
    if (!answer.ok) throw new Error('signing failed')
    expect(await crypto.finish(op('signTransaction', asked.bytes), ready.carry, answer.signature, keysAt(BIP84(0)))).toEqual({ ok: false, reason: 'bad-signature' })
  })

  it('refuses when it has no carry, or one that is not the one prepare makes', async () => {
    const built = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(0)))
    const answer = honest(ready.request.payload)
    const refused = { ok: false, reason: 'failed' }
    for (const carry of [undefined, null, 'psbt', ready.request.payload, {}, { psbt: 'x' }, { psbt: [1] }, { psbt: new Uint8Array(4) }] as Array<PlainValue | undefined>) {
      expect(await crypto.finish(op('signTransaction', built.bytes), carry, answer, keysAt(BIP84(0))), String(carry)).toEqual(refused)
    }
  })

  it('refuses a signature of an input the keys it was given do not own, and one given no key at all, whatever the request was', async () => {
    const built = buildPsbt([spend(0)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(0)))
    const answer = honest(ready.request.payload)
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, answer, keysAt(BIP84(1)))).toEqual({ ok: false, reason: 'bad-signature' })
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, answer, [])).toEqual({ ok: false, reason: 'failed' })
    expect(await crypto.finish(op('signTransaction', built.bytes), ready.carry, answer)).toEqual({ ok: false, reason: 'failed' })
  })

  it('counts the receive key of an index the wallet pinned beside the request\'s own, as a payment that spends it needs', async () => {
    const built = buildPsbt([spend(0), spend(5)], pays)
    const ready = await prepared(op('signTransaction', built.bytes), source(BIP84(0)))
    const answer = honest(ready.request.payload, BIP84(0), { ownIndexes: [5] })
    const done = await crypto.finish(op('signTransaction', built.bytes), ready.carry, answer, [...keysAt(BIP84(0)), ...keysAt(BIP84(5)).slice(0, 1)])
    expect(done).toMatchObject({ ok: true, result: { txHex: expect.any(String) } })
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
    const refused = { ok: false, reason: 'bad-signature' }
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
    const refused = { ok: false, reason: 'bad-signature' }
    expect(await crypto.finish(op('signMessage', 'Hello World'), ready.carry, new Uint8Array(3).fill(7))).toEqual(refused)
    expect(await crypto.finish(op('signMessage', 'Hello World'), ready.carry, new Uint8Array(5000).fill(1))).toEqual(refused)
    const mine = signSimple(text, keyAt(BIP84(4)), ownScript(BIP84(4), 'p2wpkh')) as Uint8Array
    for (const carry of [undefined, null, 'x', new Uint8Array(3), { payload: ready.request.payload }] as Array<PlainValue | undefined>) {
      // A request that cannot be read is judged by nobody, so nothing is said against the Account.
      expect(await crypto.finish(op('signMessage', 'Hello World'), carry, mine)).toEqual({ ok: false, reason: 'failed' })
    }
  })

  it('judges a Taproot message the same way', async () => {
    const taprootFrom = source(BIP86(2), 'p2tr')
    const ready = await prepared(op('signMessage', 'x'), taprootFrom)
    const signed = signBtcPayload(ready.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    expect((await crypto.finish(op('signMessage', 'x'), ready.carry, signed.signature)).ok).toBe(true)
    const other = signSimple(new TextEncoder().encode('x'), keyAt(BIP86(3)), ownScript(BIP86(3), 'p2tr')) as Uint8Array
    expect(await crypto.finish(op('signMessage', 'x'), ready.carry, other)).toEqual({ ok: false, reason: 'bad-signature' })
  })
})

describe('an operation it has not got', () => {
  it('is refused at finish as it is at prepare, and a refund is the wallet\'s own', async () => {
    expect(await crypto.finish(op('signLeafSpend'), undefined, new Uint8Array(3).fill(7), [])).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await crypto.finish(op('buildTransaction'), undefined, new Uint8Array(3).fill(7), [])).toEqual({ ok: false, reason: 'unsupported-operation' })
  })
})
