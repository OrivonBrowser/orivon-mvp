// A name resolver's word that it proved its answer lifts the hold only while main counts the word of its row.

import { describe, expect, it, vi } from 'vitest'
import { asCounted, isHeldStep, tryStep } from '../resolution/walk.js'
import type { NameRecord } from '../resolution/records.js'
import { ipfsContent } from '../resolution/tests/content-pointers.test-helpers.js'

const record: NameRecord = { type: 'contenthash', pointer: ipfsContent('bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'), provenance: { via: 'integration', provider: 'A resolver', proven: true, block: 7 } }
const held = (records: readonly NameRecord[]): boolean => isHeldStep(tryStep('ipfs', 'ipfs', records[0]!, false), ['node'])

describe('a proof a name resolver says of itself', () => {
  it('stands while its row\'s word counts, and is asked only where a hold could apply', async () => {
    const counts = vi.fn(async () => true)
    expect(held(await asCounted([record], 'r1', ['node'], counts))).toBe(false)
    expect(counts).toHaveBeenCalledWith('r1', undefined)
    counts.mockClear()
    await asCounted([record], 'r1', ['https'], counts)
    await asCounted([record], undefined, ['node'], counts)
    await asCounted([{ ...record, provenance: { via: 'address' } }], 'r1', ['node'], counts)
    expect(counts).not.toHaveBeenCalled()
  })

  it('does not lift the hold once that word does not count', async () => {
    expect(held(await asCounted([record], 'r1', ['node'], async () => false))).toBe(true)
  })
})
