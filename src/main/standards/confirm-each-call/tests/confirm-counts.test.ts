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

  it('count a code or a group that has no shape a standard has under other, and never keep the text', () => {
    const counts = createConfirmCounts()
    counts.note('https://private.example/bafy-folder', 'a group of a site', 'allowed')
    counts.note('FIXTURE_PUBLISH_0_1', 'Bad Group', 'declined')
    const read = counts.read()
    expect(read).toEqual([
      { code: 'other', group: 'other', allowed: 1, remembered: 0, 'by-mode': 0, declined: 0 },
      { code: 'FIXTURE_PUBLISH_0_1', group: 'other', allowed: 0, remembered: 0, 'by-mode': 0, declined: 1 }
    ])
    expect(JSON.stringify(read)).not.toMatch(/private|bafy|site/)
  })

  it('keep no more than the most pairs, and count every pair past them under other', () => {
    const counts = createConfirmCounts()
    for (let at = 0; at < MOST_PAIRS + 20; at++) counts.note(`FIXTURE_${String(at)}_0_1`, 'publish', 'allowed')
    const read = counts.read()
    expect(read).toHaveLength(MOST_PAIRS + 1)
    expect(read.at(-1)).toEqual({ code: 'other', group: 'other', allowed: 20, remembered: 0, 'by-mode': 0, declined: 0 })
    // A pair already counted goes on being counted by its own name.
    counts.note('FIXTURE_0_0_1', 'publish', 'declined')
    expect(counts.read()[0]).toEqual({ code: 'FIXTURE_0_0_1', group: 'publish', allowed: 1, remembered: 0, 'by-mode': 0, declined: 1 })
  })

  it('ignore an ending that is not one of the four words', () => {
    const counts = createConfirmCounts()
    counts.note('FIXTURE_PUBLISH_0_1', 'publish', 'held-back' as never)
    expect(counts.read()).toEqual([])
  })
})
