// A name resolver's word that it proved its answer lifts the hold only while main counts the word of its row.

import { describe, expect, it, vi } from 'vitest'
import { asCounted, isHeldStep, tryStep } from '../resolution/walk.js'
import { loadedUnderOf } from '../resolution/loaded-under.js'
import type { NameRecord } from '../resolution/records.js'
import { ipfsContent } from '../resolution/tests/content-pointers.test-helpers.js'

const record: NameRecord = { type: 'contenthash', pointer: ipfsContent('bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'), provenance: { via: 'integration', provider: 'A resolver', proven: true, block: 7 } }
const held = (records: readonly NameRecord[]): boolean => isHeldStep(tryStep('ipfs', 'ipfs', records[0]!, false), ['node'])

describe('a proof a name resolver says of itself', () => {
  const named = { name: 'site.eth', records: [record], row: 'r1' }

  it('stands while its row\'s word counts, and is asked only of a resolver that says it proved something', async () => {
    const counts = vi.fn(async () => true)
    expect(await asCounted(named, counts)).toBe(named)
    expect(counts).toHaveBeenCalledWith('r1', undefined)
    counts.mockClear()
    await asCounted({ ...named, row: undefined }, counts)
    await asCounted({ ...named, records: [{ ...record, provenance: { via: 'address' as const } }] }, counts)
    expect(counts).not.toHaveBeenCalled()
  })

  it('is disbelieved everywhere once that word does not count: the hold, the grant recorded and a service worker read the same record', async () => {
    const { records } = await asCounted(named, async () => false)
    expect(held(records)).toBe(true)
    expect(loadedUnderOf({ pointers: [{ step: 'contenthash', name: named.name, pointer: record.pointer, provenance: records[0]!.provenance }] })).toBe('unchecked-https')
  })
})
