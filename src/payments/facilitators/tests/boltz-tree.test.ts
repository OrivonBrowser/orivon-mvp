import { secp256k1 } from '@noble/curves/secp256k1'
import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import type { SubmarineSwap } from '../../clients/boltz.js'
import { SwapRefused, claimLeafScript, refundLeafScript, satsOfBitcoin, swapOutput, verifySwap } from '../boltz-tree.js'
import type { SwapInputs, SwapRefusal } from '../boltz-tree.js'
import vectors from './boltz-tree-vectors.json'
import { honestSwap } from './swap-builder.js'

type Vector = (typeof vectors.vectors)[number]

const AMOUNT = 102_000

const inputsOf = (vector: Vector): SwapInputs => ({ paymentHash: hex.decode(vector.paymentHash), refundPublicKey: hex.decode(vector.refundPublicKey), network: vector.network as SwapInputs['network'] })

function swapOf (vector: Vector, over: Partial<SubmarineSwap> = {}): SubmarineSwap {
  return {
    id: 'Ab12Cd34Ef',
    bip21: `bitcoin:${vector.address}?amount=0.00102&label=Send%20to%20BTC%20lightning`,
    address: vector.address,
    swapTree: { claimLeaf: { version: 192, output: vector.claimLeaf }, refundLeaf: { version: 192, output: vector.refundLeaf } },
    claimPublicKey: vector.claimPublicKey,
    timeoutBlockHeight: vector.timeoutBlockHeight,
    expectedAmount: AMOUNT,
    ...over
  }
}

function reasonOf (run: () => unknown): SwapRefusal | 'accepted' {
  try {
    run()
    return 'accepted'
  } catch (error) {
    if (error instanceof SwapRefused) return error.reason
    throw error
  }
}

const first = vectors.vectors[0] as Vector
const second = vectors.vectors[1] as Vector
const stranger = vectors.vectors.find((vector) => vector.claimPublicKey !== first.claimPublicKey) as Vector

describe('a swap tree as the service\'s own library builds it', () => {
  it('has a vector for every combination of key parity and key order, and for heights of every script number size', () => {
    expect(vectors.vectors.length).toBeGreaterThanOrEqual(20)
    expect(new Set(vectors.vectors.map((vector) => vector.address)).size).toBe(vectors.vectors.length)
    expect(new Set(vectors.vectors.map((vector) => vector.network))).toEqual(new Set(['mainnet', 'regtest']))
    const parities = new Set(vectors.vectors.map((vector) => vector.claimPublicKey.slice(0, 2) + vector.refundPublicKey.slice(0, 2)))
    expect(parities).toEqual(new Set(['0202', '0203', '0302', '0303']))
    const orders = new Set(vectors.vectors.map((vector) => vector.claimPublicKey.slice(2) < vector.refundPublicKey.slice(2)))
    expect(orders).toEqual(new Set([true, false]))
    expect(new Set(vectors.vectors.map((vector) => vector.refundLeaf.length)).size).toBeGreaterThanOrEqual(4)
  })

  for (const vector of vectors.vectors) {
    describe(vector.name, () => {
      it('is rebuilt byte for byte: both leaves, the internal key, the tree and the output key', () => {
        const claimLeaf = claimLeafScript(hex.decode(vector.paymentHash), hex.decode(vector.claimPublicKey))
        const refundLeaf = refundLeafScript(hex.decode(vector.refundPublicKey), vector.timeoutBlockHeight)
        expect(hex.encode(claimLeaf)).toBe(vector.claimLeaf)
        expect(hex.encode(refundLeaf)).toBe(vector.refundLeaf)
        const output = swapOutput(hex.decode(vector.claimPublicKey), hex.decode(vector.refundPublicKey), claimLeaf, refundLeaf)
        expect(hex.encode(output.internalKey)).toBe(vector.internalKey)
        expect(hex.encode(output.merkleRoot)).toBe(vector.merkleRoot)
        expect(hex.encode(output.outputKey)).toBe(vector.outputKey)
      })

      it('is accepted with the address the service computes, and gives back what it computed', () => {
        const verified = verifySwap(swapOf(vector), inputsOf(vector))
        expect(verified.address).toBe(vector.address)
        expect(hex.encode(verified.internalKey)).toBe(vector.internalKey)
        expect(hex.encode(verified.outputKey)).toBe(vector.outputKey)
        expect(hex.encode(verified.claimLeaf)).toBe(vector.claimLeaf)
        expect(hex.encode(verified.refundLeaf)).toBe(vector.refundLeaf)
      })

      it('is refused at an address built with the keys the other way round, or with one key alone', () => {
        for (const wrong of [vector.wrongOrderAddress, vector.claimKeyOnlyAddress, vector.refundKeyOnlyAddress]) {
          expect(wrong).not.toBe(vector.address)
          expect(reasonOf(() => verifySwap(swapOf(vector, { address: wrong, bip21: `bitcoin:${wrong}?amount=0.00102` }), inputsOf(vector))), wrong).toBe('address')
        }
      })

      it('is refused on the other network', () => {
        const other = vector.network === 'mainnet' ? 'regtest' : 'mainnet'
        expect(reasonOf(() => verifySwap(swapOf(vector), { ...inputsOf(vector), network: other }))).toBe('address')
      })
    })
  }
})

describe('a swap that is not the one asked for', () => {
  const ours = inputsOf(first)

  it('is refused when the service names a claim key other than the one in its script, and when it changes both together', () => {
    expect(reasonOf(() => verifySwap(swapOf(first, { claimPublicKey: stranger.claimPublicKey }), ours))).toBe('claim-leaf')
    const other = hex.decode(stranger.claimPublicKey)
    const claimLeaf = hex.encode(claimLeafScript(ours.paymentHash, other))
    expect(reasonOf(() => verifySwap(swapOf(first, { claimPublicKey: stranger.claimPublicKey, swapTree: { claimLeaf: { version: 192, output: claimLeaf }, refundLeaf: { version: 192, output: first.refundLeaf } } }), ours))).toBe('address')
  })

  it('is refused when the claim script is for another payment hash', () => {
    expect(reasonOf(() => verifySwap(swapOf(first), { ...ours, paymentHash: hex.decode(second.paymentHash) }))).toBe('claim-leaf')
  })

  it('is refused when the refund script is for another key or another height', () => {
    expect(reasonOf(() => verifySwap(swapOf(first), { ...ours, refundPublicKey: hex.decode(second.refundPublicKey) }))).toBe('refund-leaf')
    expect(reasonOf(() => verifySwap(swapOf(first, { timeoutBlockHeight: first.timeoutBlockHeight + 1 }), ours))).toBe('refund-leaf')
    expect(reasonOf(() => verifySwap(swapOf(first, { timeoutBlockHeight: first.timeoutBlockHeight - 1 }), ours))).toBe('refund-leaf')
    const early = hex.encode(refundLeafScript(ours.refundPublicKey, first.timeoutBlockHeight - 100))
    expect(reasonOf(() => verifySwap(swapOf(first, { swapTree: { claimLeaf: { version: 192, output: first.claimLeaf }, refundLeaf: { version: 192, output: early } } }), ours))).toBe('refund-leaf')
  })

  it('is refused when a leaf is of another script version, or carries more than the script', () => {
    expect(reasonOf(() => verifySwap(swapOf(first, { swapTree: { claimLeaf: { version: 193, output: first.claimLeaf }, refundLeaf: { version: 192, output: first.refundLeaf } } }), ours))).toBe('claim-leaf')
    expect(reasonOf(() => verifySwap(swapOf(first, { swapTree: { claimLeaf: { version: 192, output: first.claimLeaf }, refundLeaf: { version: 196, output: first.refundLeaf } } }), ours))).toBe('refund-leaf')
    expect(reasonOf(() => verifySwap(swapOf(first, { swapTree: { claimLeaf: { version: 192, output: `${first.claimLeaf}51` }, refundLeaf: { version: 192, output: first.refundLeaf } } }), ours))).toBe('claim-leaf')
    expect(reasonOf(() => verifySwap(swapOf(first, { swapTree: { claimLeaf: { version: 192, output: first.refundLeaf }, refundLeaf: { version: 192, output: first.claimLeaf } } }), ours))).toBe('claim-leaf')
  })

  it('is refused when the service\'s key is the refund key, which would let it spend the refund path', () => {
    expect(reasonOf(() => verifySwap(swapOf(first, { claimPublicKey: first.refundPublicKey }), ours))).toBe('claim-key')
  })

  it('is refused when the service\'s key is not a compressed key of the curve', () => {
    let offCurve = ''
    for (let x = 1; offCurve === ''; x += 1) {
      const candidate = `02${x.toString(16).padStart(64, '0')}`
      try { secp256k1.ProjectivePoint.fromHex(candidate) } catch { offCurve = candidate }
    }
    for (const bad of [offCurve, first.claimPublicKey.slice(2), `04${first.claimPublicKey.slice(2)}`, `${first.claimPublicKey}00`, 'zz', '', `00${'00'.repeat(32)}`]) {
      expect(reasonOf(() => verifySwap(swapOf(first, { claimPublicKey: bad }), ours)), bad).toBe('claim-key')
    }
  })

  it('is refused when our own key is not a compressed key of the curve', () => {
    expect(reasonOf(() => verifySwap(swapOf(first), { ...ours, refundPublicKey: new Uint8Array(33) }))).toBe('refund-key')
    expect(reasonOf(() => verifySwap(swapOf(first), { ...ours, refundPublicKey: ours.refundPublicKey.subarray(1) }))).toBe('refund-key')
  })
})

describe('the payment link of a swap', () => {
  const ours = inputsOf(first)

  it('names the address and the amount of the swap, in capitals or lower case, with the amount as the service writes it', () => {
    for (const amount of ['0.00102', '0.00102000', '0.001020']) expect(reasonOf(() => verifySwap(swapOf(first, { bip21: `bitcoin:${first.address}?amount=${amount}` }), ours)), amount).toBe('accepted')
    expect(reasonOf(() => verifySwap(swapOf(first, { bip21: `bitcoin:${first.address.toUpperCase()}?amount=0.00102` }), ours))).toBe('accepted')
    expect(reasonOf(() => verifySwap(swapOf(first, { bip21: `bitcoin:${first.address}?label=x&amount=0.00102` }), ours))).toBe('accepted')
  })

  it('is refused when it names another address, another amount, or no amount', () => {
    const other = second.address
    for (const bip21 of [
      `bitcoin:${other}?amount=0.00102`,
      `bitcoin:${first.address}?amount=0.00103`,
      `bitcoin:${first.address}?amount=0.00101999`,
      `bitcoin:${first.address}?amount=1`,
      `bitcoin:${first.address}?amount=`,
      `bitcoin:${first.address}?amount=1e-3`,
      `bitcoin:${first.address}?amount=-0.00102`,
      `bitcoin:${first.address}?amount=0.001020001`,
      `bitcoin:${first.address}?label=Send`,
      `bitcoin:${first.address}`,
      `bitcoin:${first.address}x?amount=0.00102`,
      `bitcoin:?amount=0.00102`
    ]) expect(reasonOf(() => verifySwap(swapOf(first, { bip21 }), ours)), bip21).toBe('link')
  })

  it('is refused when the amount the service wants is not the one in the link', () => {
    expect(reasonOf(() => verifySwap(swapOf(first, { expectedAmount: AMOUNT + 1 }), ours))).toBe('link')
  })

  it('reads an amount of bitcoin as whole satoshis, and nothing that is not one', () => {
    expect(satsOfBitcoin('0.00102')).toBe(102_000)
    expect(satsOfBitcoin('1')).toBe(100_000_000)
    expect(satsOfBitcoin('0.00000001')).toBe(1)
    expect(satsOfBitcoin('21000000')).toBe(2_100_000_000_000_000)
    expect(satsOfBitcoin('0')).toBe(0)
    for (const bad of [null, '', '.5', '1.', '-1', '1e-3', '0.123456789', '1,5', ' 1', '1 ', 'abc', '123456789', '0x10']) expect(satsOfBitcoin(bad), String(bad)).toBeNull()
  })
})

describe('the swap the tests of the facilitator build', () => {
  it('is the swap the vectors hold', () => {
    const swap = honestSwap({ paymentHash: hex.decode(first.paymentHash), refundPublicKey: hex.decode(first.refundPublicKey), claimPublicKey: hex.decode(first.claimPublicKey), timeoutBlockHeight: first.timeoutBlockHeight, expectedAmount: AMOUNT, network: 'mainnet' })
    expect(swap.address).toBe(first.address)
    expect(swap.swapTree.claimLeaf.output).toBe(first.claimLeaf)
    expect(swap.swapTree.refundLeaf.output).toBe(first.refundLeaf)
  })
})
