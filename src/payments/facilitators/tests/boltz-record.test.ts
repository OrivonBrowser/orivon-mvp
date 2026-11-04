import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import type { BoltzSwapRecord } from '../boltz.js'
import { rebuildSwap } from '../boltz-record.js'
import { HASH, keyOf, recordOf } from './swap-builder.js'

describe('the swap a record stands for', () => {
  it('is rebuilt from the hash, the keys and the timeout, with the output the record names', () => {
    const rebuilt = rebuildSwap(recordOf())
    expect(rebuilt).not.toBeNull()
    expect(hex.encode(rebuilt?.outputKey ?? new Uint8Array())).toBe(recordOf().outputKey)
    expect(hex.encode(rebuilt?.paymentHash ?? new Uint8Array())).toBe(hex.encode(HASH))
    expect(rebuilt?.tree.timeoutBlockHeight).toBe(870_144)
    expect(Array.from(rebuilt?.outputScript ?? [])).toEqual([0x51, 0x20, ...hex.decode(recordOf().outputKey)])
  })

  it('is rebuilt on the regtest network too', () => {
    expect(rebuildSwap(recordOf({}, 'regtest'))).not.toBeNull()
  })

  it.each<[string, Partial<BoltzSwapRecord>]>([
    ['another address', { address: 'bc1p0000000000000000000000000000000000000000000000000000qqq' }],
    ['a timeout the leaves were not built for', { timeoutBlockHeight: 870_145 }],
    ['another payment hash', { paymentHash: 'ab'.repeat(32) }],
    ['another refund key', { refundPublicKey: hex.encode(keyOf(8)) }],
    ['another internal key', { internalKey: 'ab'.repeat(32) }],
    ['another output key', { outputKey: 'ab'.repeat(32) }],
    ['another claim leaf', { claimLeaf: 'ab'.repeat(40) }],
    ['another merkle root', { merkleRoot: 'ab'.repeat(32) }],
    ['a network the address is not for', { network: 'regtest' }]
  ])('is nothing for a record with %s', (_name, change) => {
    expect(rebuildSwap(recordOf(change))).toBeNull()
  })

  it('is nothing for a key that is not on the curve', () => {
    expect(rebuildSwap(recordOf({ claimPublicKey: `02${'00'.repeat(32)}` }))).toBeNull()
  })
})
