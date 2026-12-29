// How the calls of a "confirm each call" group ended, counted for the report: by the standard's code and group and by four fixed words, and nothing that names a site, an address or a folder.
import { describe, expect, it } from 'vitest'
import { MOST_PAIRS } from '../../../diagnostics/confirm-each-call-hook.js'
import { createConfirmCounts } from '../confirm-counts.js'

describe('the counts of how the calls of a confirm-each-call group ended', () => {
  it('start empty, and count each ending of a code and group apart', () => {
    const counts = createConfirmCounts()
    expect(counts.read()).toEqual([])
    counts.note('FIXTURE_PUBLISH_0_1', 'publish', 'allowed')
    counts.note('FIXTURE_PUBLISH_0_1', 'publish', 'allowed')
    counts.note('FIXTURE_PUBLISH_0_1', 'publish', 'remembered')
    counts.note('FIXTURE_PUBLISH_0_1', 'publish', 'declined')
    counts.note('FIXTURE_PUBLISH_0_1', 'names', 'by-mode')
    expect(counts.read()).toEqual([
      { code: 'FIXTURE_PUBLISH_0_1', group: 'publish', allowed: 2, remembered: 1, 'by-mode': 0, declined: 1 },
      { code: 'FIXTURE_PUBLISH_0_1', group: 'names', allowed: 0, remembered: 0, 'by-mode': 1, declined: 0 }
    ])
  })

  it('count the code and the group of an installed standard under other, both, and never keep the text', () => {
    const counts = createConfirmCounts()
    // A standard an integration brought: its code carries its definer, and its group is any word its author chose.
    counts.note('ACME_0_1@alice.example', 'alice-example-com', 'allowed')
    counts.note('ACME_0_1@alice.example', 'publish', 'declined')
    // A code or a group of no shape a standard has.
    counts.note('https://private.example/bafy-folder', 'a group of a site', 'allowed')
    counts.note('FIXTURE_PUBLISH_0_1', 'Bad Group', 'remembered')
    const read = counts.read()
    expect(read).toEqual([{ code: 'other', group: 'other', allowed: 2, remembered: 1, 'by-mode': 0, declined: 1 }])
    expect(JSON.stringify(read)).not.toMatch(/private|bafy|site|acme|alice|publish/i)
  })

  it('keep no more than the most pairs, and count every official pair past them under other', () => {
    const counts = createConfirmCounts()
    for (let at = 0; at < MOST_PAIRS + 20; at++) counts.note(`FIXTURE${String(at)}_0_1`, 'publish', 'allowed')
    const read = counts.read()
    expect(read).toHaveLength(MOST_PAIRS + 1)
    expect(read.at(-1)).toEqual({ code: 'other', group: 'other', allowed: 20, remembered: 0, 'by-mode': 0, declined: 0 })
    // A pair already counted goes on being counted by its own name.
    counts.note('FIXTURE0_0_1', 'publish', 'declined')
    expect(counts.read()[0]).toEqual({ code: 'FIXTURE0_0_1', group: 'publish', allowed: 1, remembered: 0, 'by-mode': 0, declined: 1 })
  })

  it('leave every official pair counted by its own name however many pairs installed standards bring', () => {
    const counts = createConfirmCounts()
    // An integration that defines many standards, each with many groups, and calls each: one slot is all they take.
    for (let at = 0; at < MOST_PAIRS * 2; at++) counts.note(`ACME${String(at)}_0_1@alice.example`, `group-${String(at)}`, 'allowed')
    for (let at = 0; at < MOST_PAIRS - 1; at++) counts.note(`FIXTURE${String(at)}_0_1`, 'publish', 'allowed')
    counts.note('FIXTURE_LAST_0_1', 'publish', 'by-mode')
    const read = counts.read()
    expect(read.filter((entry) => entry.code === 'other')).toEqual([{ code: 'other', group: 'other', allowed: MOST_PAIRS * 2, remembered: 0, 'by-mode': 0, declined: 0 }])
    expect(read.filter((entry) => entry.code.startsWith('FIXTURE'))).toHaveLength(MOST_PAIRS)
    expect(read.find((entry) => entry.code === 'FIXTURE_LAST_0_1')).toEqual({ code: 'FIXTURE_LAST_0_1', group: 'publish', allowed: 0, remembered: 0, 'by-mode': 1, declined: 0 })
  })

  it('ignore an ending that is not one of the four words', () => {
    const counts = createConfirmCounts()
    counts.note('FIXTURE_PUBLISH_0_1', 'publish', 'held-back' as never)
    expect(counts.read()).toEqual([])
  })
})
