import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { vectors } from './vector-rows.js'

const OPTIONS = { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true }
const fromHex = (text: string): Uint8Array => hex.decode(text)

describe('the pinned signing library against the published BIP-341 key-path vectors', () => {
  const row = vectors.taprootKeyPath[0]
  if (row === undefined) throw new Error('the table has the key-path rows')

  for (const input of row.inputs) {
    it(`input ${String(input.inputIndex)} (type ${String(input.hashType)}, ${input.merkleRoot === null ? 'no script tree' : 'with a script tree'}): the signature is the published one`, () => {
      const tx = Transaction.fromRaw(fromHex(row.rawUnsignedTx), OPTIONS)
      row.utxosSpent.forEach((spent, at) => { tx.updateInput(at, { witnessUtxo: { script: fromHex(spent.scriptPubKey), amount: BigInt(spent.amountSats) } }, true) })
      tx.updateInput(input.inputIndex, {
        sighashType: input.hashType,
        tapInternalKey: fromHex(input.internalPublicKey),
        ...(input.merkleRoot === null ? {} : { tapMerkleRoot: fromHex(input.merkleRoot) })
      }, true)
      expect(tx.signIdx(fromHex(input.internalPrivateKey), input.inputIndex, [input.hashType], new Uint8Array(32))).toBe(true)
      tx.finalizeIdx(input.inputIndex)
      expect(hex.encode(tx.getInput(input.inputIndex).finalScriptWitness?.[0] ?? new Uint8Array())).toBe(input.witness)
    })
  }

  it('covers the key-path rows of the published table with each type used, 7 in all', () => {
    expect(row.inputs).toHaveLength(7)
    expect(new Set(row.inputs.map((input) => input.hashType))).toEqual(new Set([0, 1, 2, 3, 129, 130, 131]))
  })
})

describe('the pinned signing library against the published BIP-143 native P2WPKH example', () => {
  const example = vectors.p2wpkhSighash[0]
  if (example === undefined) throw new Error('the table has the BIP-143 row')

  it('computes the published sighash and signs it to the published signature', () => {
    const tx = Transaction.fromRaw(fromHex(example.unsignedTx), { ...OPTIONS, allowLegacyWitnessUtxo: true })
    const spent = example.inputs[example.inputIndex]
    if (spent === undefined) throw new Error('the row names the input it signs')
    const script = fromHex(spent.scriptPubKey)
    const scriptCode = fromHex(`76a914${hex.encode(script.subarray(2))}88ac`)
    const digest = tx.preimageWitnessV0(example.inputIndex, scriptCode, 1, BigInt(spent.amountSats))
    expect(hex.encode(digest)).toBe(example.sigHash)
    const first = example.inputs[0]
    if (first === undefined) throw new Error('the row lists both inputs')
    tx.updateInput(example.inputIndex, { witnessUtxo: { script, amount: BigInt(spent.amountSats) } }, true)
    expect(tx.signIdx(fromHex(example.privateKey), example.inputIndex, [1])).toBe(true)
    const signature = tx.getInput(example.inputIndex).partialSig?.[0]?.[1]
    expect(hex.encode(signature ?? new Uint8Array())).toBe(example.signature)
  })
})
