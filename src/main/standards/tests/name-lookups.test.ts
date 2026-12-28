import { describe, expect, it } from 'vitest'
import { NAME_LOOKUP_ENDINGS } from '../../diagnostics/name-lookup-hook.js'
import { createNameLookupCounts } from '../builtin-providers/name-lookups.js'
import type { NameLookupEnding } from '../builtin-providers/name-lookups.js'

describe('the count of name lookups', () => {
  it('starts at nothing for each ending, and counts each ending apart', () => {
    const counts = createNameLookupCounts()
    expect(counts.read()).toEqual({ answered: 0, refusedOffchain: 0, failed: 0 })
    counts.note('answered')
    counts.note('answered')
    counts.note('refusedOffchain')
    expect(counts.read()).toEqual({ answered: 2, refusedOffchain: 1, failed: 0 })
  })

  it('counts only the endings a report states, and a reading is a copy', () => {
    const counts = createNameLookupCounts()
    counts.note('somewhere.eth' as NameLookupEnding)
    counts.note('failed')
    const read = counts.read()
    expect(Object.keys(read)).toEqual([...NAME_LOOKUP_ENDINGS])
    expect(read).toEqual({ answered: 0, refusedOffchain: 0, failed: 1 })
    counts.note('failed')
    expect(read.failed).toBe(1)
  })
})
