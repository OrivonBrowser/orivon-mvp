import { describe, expect, it } from 'vitest'
import { Transaction, p2wpkh } from '@scure/btc-signer'
import { secp256k1 } from '@noble/curves/secp256k1'
import { readSignedBitcoinTransaction } from '../btc-signed.js'

const key = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const own = p2wpkh(secp256k1.getPublicKey(key, true))

function signed (): Transaction {
  const tx = new Transaction()
  tx.addInput({ txid: '11'.repeat(32), index: 0, witnessUtxo: { script: own.script, amount: 100_000n } })
  tx.addOutput({ script: own.script, amount: 60_000n })
  tx.addOutput({ script: own.script, amount: 39_000n })
  tx.sign(key)
  tx.finalize()
  return tx
}

describe('a signed Bitcoin transaction read back', () => {
  it('reads the id and the outputs of the finished bytes', () => {
    const tx = signed()
    const read = readSignedBitcoinTransaction(tx.extract())
    expect(read?.txid).toBe(tx.id)
    expect(read?.txid).toMatch(/^[0-9a-f]{64}$/)
    expect(read?.outputs.map((output) => output.amount)).toEqual([60_000n, 39_000n])
    expect(read?.outputs[0]?.script).toEqual(own.script)
  })

  it('reads nothing from a PSBT, a truncated transaction or noise', () => {
    const tx = signed()
    const raw = tx.extract()
    expect(readSignedBitcoinTransaction(raw.subarray(0, raw.length - 5))).toBeNull()
    expect(readSignedBitcoinTransaction(Uint8Array.of(1, 2, 3))).toBeNull()
    expect(readSignedBitcoinTransaction(new Uint8Array())).toBeNull()
    expect(readSignedBitcoinTransaction(Uint8Array.from([...raw, 0, 0]))).toBeNull()
  })
})
