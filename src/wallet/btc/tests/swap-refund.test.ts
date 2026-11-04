import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { hex } from '@scure/base'
import { Script, SigHash, Transaction, p2tr, taprootListToTree } from '@scure/btc-signer'
import { keyAggExport, keyAggregate } from '@scure/btc-signer/musig2.js'
import { TAP_LEAF_VERSION } from '@scure/btc-signer/payment.js'
import { describe, expect, it } from 'vitest'
import { compressedPublicKey } from '../../keys/secp256k1.js'
import { MAX_REFUND_FEE_RATE, REFUND_SEQUENCE, buildSwapRefund, finishRefund, inspectSwapRefund, parseSwapRefundPath, refundDigest, refundLeaf, refundOutput } from '../swap-refund.js'
import type { Lockup, RefundTree } from '../swap-refund.js'
import { swapRefundPath } from '../btc-address-lists.js'
import { privateKeyAt, publicKeyAt } from './psbt-fixtures.js'

const HEIGHT = 870_123
const refundKey = privateKeyAt(swapRefundPath('mainnet', 4))
const refundPublic = compressedPublicKey(refundKey)
const serviceKey = secp256k1.getPublicKey(new Uint8Array(32).fill(3), true)
const claimLeaf = Script.encode(['HASH160', new Uint8Array(20).fill(7), 'EQUALVERIFY', serviceKey.subarray(1), 'CHECKSIG'])
const internalKey = keyAggExport(keyAggregate([serviceKey, refundPublic]))
const tree: RefundTree = { refundPublicKey: refundPublic, timeoutBlockHeight: HEIGHT, internalKey, claimLeaf }
const payee = Uint8Array.from([0, 20, ...publicKeyAt("m/84'/0'/0'/0/0").slice(0, 20)])
const lockup: Lockup = { txid: 'ab'.repeat(32), vout: 1, sats: 150_000n }
const outputKey = refundOutput(tree).outputKey

function built (overrides: Partial<{ tree: RefundTree, key: Uint8Array, lockup: Lockup, pay: Uint8Array, rate: number }> = {}): Uint8Array {
  const result = buildSwapRefund(overrides.tree ?? tree, overrides.key ?? outputKey, overrides.lockup ?? lockup, overrides.pay ?? payee, overrides.rate ?? 12)
  if (!result.ok) throw new Error(`not built: ${result.reason}`)
  return result.psbt
}

describe('the output a swap tree commits to', () => {
  it('is the output and the control block the signing library computes for the same two leaves', () => {
    const leaf = refundLeaf(refundPublic, HEIGHT)
    const library = p2tr(internalKey, taprootListToTree([{ script: claimLeaf, leafVersion: TAP_LEAF_VERSION }, { script: leaf, leafVersion: TAP_LEAF_VERSION }]), undefined, true)
    const ours = refundOutput(tree)
    expect(hex.encode(library.script)).toBe(hex.encode(Uint8Array.from([0x51, 0x20, ...ours.outputKey])))
    const entry = library.tapLeafScript?.find(([, script]) => hex.encode(script.subarray(0, -1)) === hex.encode(leaf))
    expect(entry).toBeDefined()
    const control = entry?.[0]
    expect(control?.version).toBe(TAP_LEAF_VERSION + ours.parity)
    expect(hex.encode(control?.merklePath[0] ?? new Uint8Array())).toBe(hex.encode(ours.sibling))
    expect(ours.controlBlock).toHaveLength(65)
  })
})

describe('building the refund', () => {
  it('spends the one outpoint through the refund leaf at the swap height with the sequence that lets the time lock count, and pays the one script', () => {
    const read = inspectSwapRefund(built(), refundPublic)
    if (!read.ok) throw new Error(`refused: ${read.reason}`)
    const input = read.tx.getInput(0)
    expect(hex.encode(input.txid ?? new Uint8Array())).toBe(lockup.txid)
    expect(input.index).toBe(1)
    expect(read.height).toBe(HEIGHT)
    expect(read.tx.lockTime).toBe(HEIGHT)
    expect(input.sequence).toBe(REFUND_SEQUENCE)
    expect(hex.encode(read.payScript)).toBe(hex.encode(payee))
    expect(read.paySats + read.feeSats).toBe(lockup.sats)
    expect(read.feeSats).toBeGreaterThan(0n)
  })

  it('refuses a rate of zero or above the bound, a lockup the fee would leave as dust, and an output the tree does not commit to', () => {
    expect(buildSwapRefund(tree, outputKey, lockup, payee, 0)).toEqual({ ok: false, reason: 'fee-rate' })
    expect(buildSwapRefund(tree, outputKey, lockup, payee, MAX_REFUND_FEE_RATE + 1)).toEqual({ ok: false, reason: 'fee-rate' })
    expect(buildSwapRefund(tree, outputKey, { ...lockup, sats: 600n }, payee, 12)).toEqual({ ok: false, reason: 'dust' })
    expect(buildSwapRefund(tree, new Uint8Array(32).fill(5), lockup, payee, 12)).toEqual({ ok: false, reason: 'tree' })
  })
})

describe('finishing the refund', () => {
  const finished = (): Uint8Array => {
    const read = inspectSwapRefund(built(), refundPublic)
    if (!read.ok) throw new Error(`refused: ${read.reason}`)
    return finishRefund(read, schnorr.sign(refundDigest(read), refundKey, new Uint8Array(32)))
  }

  it('writes the witness [signature, leaf, control block] around a valid script-path signature, and the transaction is final', () => {
    const tx = Transaction.fromPSBT(finished(), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
    const witness = tx.getInput(0).finalScriptWitness
    expect(witness).toHaveLength(3)
    const [signature, leaf, control] = witness as [Uint8Array, Uint8Array, Uint8Array]
    expect(signature).toHaveLength(64)
    expect(hex.encode(leaf)).toBe(hex.encode(refundLeaf(refundPublic, HEIGHT)))
    expect(hex.encode(control)).toBe(hex.encode(refundOutput(tree).controlBlock))
    const unsigned = Transaction.fromPSBT(built(), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
    const digest = unsigned.preimageWitnessV1(0, [Uint8Array.from([0x51, 0x20, ...outputKey])], SigHash.DEFAULT, [lockup.sats], undefined, leaf, TAP_LEAF_VERSION)
    expect(hex.encode(digest)).toBe(hex.encode(refundDigest(inspectSwapRefund(built(), refundPublic) as never)))
    expect(schnorr.verify(signature, digest, refundPublic.subarray(1))).toBe(true)
    expect(() => tx.extract()).not.toThrow()
  })

  it('refuses to read the PSBT for a key that is not the one the leaf names', () => {
    expect(inspectSwapRefund(built(), compressedPublicKey(new Uint8Array(32).fill(9)))).toEqual({ ok: false, reason: 'leaf' })
  })
})

describe('what is not a refund', () => {
  const reason = (bytes: Uint8Array): string => {
    const read = inspectSwapRefund(bytes, refundPublic)
    return read.ok ? 'accepted' : read.reason
  }
  const rebuilt = (change: (tx: Transaction) => void): Uint8Array => {
    const tx = Transaction.fromPSBT(built(), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
    change(tx)
    return tx.toPSBT(0)
  }

  it('accepts the one it builds, and nothing that is not a PSBT', () => {
    expect(reason(built())).toBe('accepted')
    expect(reason(new Uint8Array([1, 2, 3]))).toBe('unreadable')
  })

  it('refuses a second output, a second input and a spend with no leaf', () => {
    expect(reason(rebuilt((tx) => { tx.addOutput({ script: payee, amount: 1_000n }) }))).toBe('shape')
    expect(reason(rebuilt((tx) => { tx.addInput({ txid: 'cd'.repeat(32), index: 0, witnessUtxo: { script: payee, amount: 1_000n } }) }))).toBe('shape')
    expect(reason(rebuiltWith({ noLeaf: true }))).toBe('shape')
  })

  it('refuses a time lock the leaf does not demand, a final sequence and a leaf for another key', () => {
    expect(reason(rebuiltWith({ lockTime: HEIGHT - 1 }))).toBe('leaf')
    expect(reason(rebuiltWith({ lockTime: 0 }))).toBe('locktime')
    expect(reason(rebuilt((tx) => { tx.updateInput(0, { sequence: 0xffffffff }, true) }))).toBe('sequence')
    expect(inspectSwapRefund(built(), compressedPublicKey(new Uint8Array(32).fill(9)))).toEqual({ ok: false, reason: 'leaf' })
  })

  it('refuses an output the leaf does not commit to, and a control block that is not the leaf\'s', () => {
    expect(reason(rebuilt((tx) => { tx.updateInput(0, { witnessUtxo: { script: Uint8Array.from([0x51, 0x20, ...new Uint8Array(32).fill(1)]), amount: lockup.sats } }, true) }))).toBe('tree')
    expect(reason(rebuiltWith({ sibling: new Uint8Array(32).fill(2) }))).toBe('tree')
  })

  it('refuses an output above the input and a fee above the bound', () => {
    expect(reason(rebuiltWith({ paying: lockup.sats + 1n }))).toBe('amount')
    expect(reason(rebuiltWith({ paying: 20_000n }))).toBe('fee')
  })
})

/** A refund PSBT whose leaf is for HEIGHT while its time lock, or its payment, is changed. */
function rebuiltWith (options: { lockTime?: number, paying?: bigint, noLeaf?: boolean, sibling?: Uint8Array }): Uint8Array {
  const leaf = refundLeaf(refundPublic, HEIGHT)
  const made = refundOutput(tree)
  const tx = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true, lockTime: options.lockTime ?? HEIGHT })
  tx.addInput({
    txid: lockup.txid,
    index: lockup.vout,
    sequence: REFUND_SEQUENCE,
    witnessUtxo: { script: Uint8Array.from([0x51, 0x20, ...made.outputKey]), amount: lockup.sats },
    ...(options.noLeaf === true ? {} : { tapLeafScript: [[{ version: TAP_LEAF_VERSION + made.parity, internalKey, merklePath: [options.sibling ?? made.sibling] }, Uint8Array.from([...leaf, TAP_LEAF_VERSION])]] })
  })
  tx.addOutput({ script: payee, amount: options.paying ?? 140_000n })
  return tx.toPSBT(0)
}

describe('the path of a refund key', () => {
  it('is exactly the swap-refund chain of the first account, on either coin type, and no other path', () => {
    expect(parseSwapRefundPath(swapRefundPath('mainnet', 7))).toEqual({ coin: 0, index: 7 })
    expect(parseSwapRefundPath(swapRefundPath('regtest', 0))).toEqual({ coin: 1, index: 0 })
    for (const path of ["m/84'/0'/0'/0/7", "m/84'/0'/0'/1/7", "m/86'/0'/0'/2/7", "m/84'/0'/1'/2/7", "m/84'/2'/0'/2/7", "m/84'/0'/0'/2/7/1", "m/84'/0'/0'/2/2147483648", 'm/84', '']) expect(parseSwapRefundPath(path)).toBeNull()
  })
})
