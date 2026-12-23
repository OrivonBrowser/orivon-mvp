import { sha256 } from '@noble/hashes/sha2.js'
import { Script, Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { classifySpend, readSpendingTransaction } from '../swap-spend.js'
import { refundLeaf, refundOutput } from '../swap-refund.js'
import { CLAIM_LEAF, HEIGHT, LOCKUP, SERVICE_KEY, swapFixture } from './swap-fixtures.js'

const swap = swapFixture(2)
const refund = refundLeaf(swap.refundPublic, HEIGHT)
const control = refundOutput(swap.tree).controlBlock
const outpoint = { txid: LOCKUP.txid, index: LOCKUP.vout }
const payee = Uint8Array.from([0, 20, ...SERVICE_KEY.subarray(1, 21)])

/** The bytes of a transaction that spends the lockup with `witness`. */
function spending (witness: Uint8Array[], spent = outpoint): Uint8Array {
  const tx = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })
  tx.addInput({ txid: spent.txid, index: spent.index, witnessUtxo: { script: Uint8Array.from([0x51, 0x20, ...swap.outputKey]), amount: LOCKUP.sats } })
  tx.addOutput({ script: payee, amount: 140_000n })
  tx.updateInput(0, { finalScriptWitness: witness }, true)
  return tx.extract()
}

const signature = new Uint8Array(64).fill(9)
const preimage = sha256(new Uint8Array([1, 2, 3]))

describe('reading the transaction that spent a lockup', () => {
  it('reads the outpoint and the witness of every input, and nothing from bytes that are not a transaction', () => {
    const read = readSpendingTransaction(spending([signature, preimage, CLAIM_LEAF, control]))
    expect(read?.inputs).toHaveLength(1)
    expect(read?.inputs[0]).toMatchObject({ txid: LOCKUP.txid, index: LOCKUP.vout })
    expect(read?.inputs[0]?.witness).toHaveLength(4)
    expect(read?.inputs[0]?.sequence).toBe(0xffffffff)
    expect(read?.lockTime).toBe(0)
    expect(read?.outputs).toEqual([{ script: payee, amount: 140_000n }])
    expect(readSpendingTransaction(new Uint8Array([1, 2, 3]))).toBeNull()
  })
})

describe('the way a lockup was spent', () => {
  const classified = (witness: Uint8Array[], spent = outpoint): ReturnType<typeof classifySpend> => {
    const read = readSpendingTransaction(spending(witness, spent))
    if (read === null) throw new Error('not a transaction')
    return classifySpend(read, outpoint, CLAIM_LEAF, refund)
  }

  it('is a claim, with the item the leaf is given, when the witness carries the claim leaf', () => {
    const spend = classified([signature, preimage, CLAIM_LEAF, control])
    expect(spend?.kind).toBe('claim')
    expect(spend?.kind === 'claim' ? Array.from(spend.preimage) : []).toEqual(Array.from(preimage))
  })

  it('is a refund when the witness carries the refund leaf', () => {
    expect(classified([signature, refund, control])).toEqual({ kind: 'refund' })
  })

  it('is another way for a key-path spend and for a leaf that is neither', () => {
    expect(classified([signature])).toEqual({ kind: 'other' })
    expect(classified([signature, Script.encode(['RETURN']), control])).toEqual({ kind: 'other' })
    expect(classified([signature, preimage, refund, control])).toEqual({ kind: 'other' })
  })

  it('is nothing for a transaction that spends another output', () => {
    expect(classified([signature, refund, control], { txid: 'cd'.repeat(32), index: 0 })).toBeNull()
    expect(classified([signature, refund, control], { txid: LOCKUP.txid, index: 0 })).toBeNull()
  })
})
