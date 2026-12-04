import { secp256k1 } from '@noble/curves/secp256k1'
import { Transaction, p2tr, p2wpkh } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { isSerializedTransaction } from '../transaction.js'

const hex = (text: string): Uint8Array => Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
/** The first transaction of the Bitcoin chain: version 1, no witnesses, one input and one output. */
const COINBASE = hex('01000000010000000000000000000000000000000000000000000000000000000000000000ffffffff4d04ffff001d0104455468652054696d65732030332f4a616e2f32303039204368616e63656c6c6f72206f6e206272696e6b206f66207365636f6e64206261696c6f757420666f722062616e6b73ffffffff0100f2052a01000000434104678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5fac00000000')

const key = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const publicKey = secp256k1.getPublicKey(key, true)

/** A transaction a wallet signs: `kind` names the script its one input spends. */
function signed (kind: 'p2wpkh' | 'p2tr', outputs = 2): Uint8Array {
  const own = kind === 'p2wpkh' ? p2wpkh(publicKey) : p2tr(publicKey.subarray(1))
  const tx = new Transaction()
  tx.addInput({ txid: '11'.repeat(32), index: 0, witnessUtxo: { script: own.script, amount: 10_000_000n }, ...(kind === 'p2tr' ? { tapInternalKey: publicKey.subarray(1) } : {}) })
  for (let output = 0; output < outputs; output++) tx.addOutput({ script: own.script, amount: 1_000n })
  tx.sign(key)
  tx.finalize()
  return tx.extract()
}

describe('a serialized Bitcoin transaction', () => {
  it('is recognised without witnesses, with the witnesses of a native SegWit input, and with those of a Taproot input', () => {
    expect(COINBASE.length).toBe(204)
    expect(isSerializedTransaction(COINBASE)).toBe(true)
    for (const kind of ['p2wpkh', 'p2tr'] as const) {
      const raw = signed(kind)
      expect(raw[4], kind).toBe(0)
      expect(raw[5], kind).toBe(1)
      expect(isSerializedTransaction(raw), kind).toBe(true)
    }
  })

  it('is recognised however many outputs it has, a count past one byte included', () => {
    for (const outputs of [1, 3, 253, 300]) expect(isSerializedTransaction(signed('p2wpkh', outputs)), String(outputs)).toBe(true)
  })

  it('is not recognised when a byte is missing or one is added, wherever it is cut', () => {
    for (const raw of [COINBASE, signed('p2wpkh'), signed('p2tr')]) {
      for (let cut = 0; cut < raw.length; cut++) expect(isSerializedTransaction(raw.subarray(0, cut)), `cut at ${String(cut)}`).toBe(false)
      expect(isSerializedTransaction(Uint8Array.from([...raw, 0]))).toBe(false)
    }
  })

  it('is not recognised for what cannot be one: nothing, a byte, six bytes, no input, no output, a length that runs past the end', () => {
    expect(isSerializedTransaction(new Uint8Array(0))).toBe(false)
    expect(isSerializedTransaction(hex('00'))).toBe(false)
    expect(isSerializedTransaction(hex('0200000001ff'))).toBe(false)
    expect(isSerializedTransaction(hex('01000000' + '00' + '01' + '0000000000000000' + '00' + '00000000'))).toBe(false)
    expect(isSerializedTransaction(hex('01000000' + '01' + '11'.repeat(32) + '00000000' + '00' + 'ffffffff' + '00' + '00000000'))).toBe(false)
    expect(isSerializedTransaction(hex('01000000' + '01' + '11'.repeat(32) + '00000000' + 'ff' + 'ff'.repeat(8) + 'ffffffff' + '01' + '00'.repeat(8) + '00' + '00000000'))).toBe(false)
  })
})
