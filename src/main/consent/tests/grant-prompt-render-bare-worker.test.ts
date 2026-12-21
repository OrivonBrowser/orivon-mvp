import { describe, expect, it } from 'vitest'
import { summaryAtLevel } from '../grant-level.js'
import { describeCapabilityGrant, describeGrantRequest } from '../grant-prompt-render.js'
import { WARNING_MARK } from '../grant-prompt-connect.js'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'

// The words a person reads for `bare.worker` (provisional), split into their own file as the other kinds' are.

describe('describeCapabilityGrant -- bare.worker', () => {
  const row = describeCapabilityGrant('bare.worker', [])

  it('warns, and says a program runs with everything the person can do on the computer', () => {
    expect(row.warning).toBe(true)
    expect(row.message).toBe(`${WARNING_MARK}Run a program on your computer with everything you can do on it`)
    expect(row.explanation).toContain('not limited by Orivon')
  })

  it('keeps its warning, its words and its explanation at every Web3 Score level, Level 4 included', () => {
    for (const level of [1, 2, 3, 4, undefined] as const) expect(summaryAtLevel(row, level)).toBe(row)
  })

  it('says the same in a one-capability prompt', () => {
    const manifest = manifestWith({ bare: { worker: { pack: 'worker/', entries: ['main.js'] } } } as never)
    const content = describeGrantRequest('https://app.example', manifest, 'bare.worker', [], 4)
    expect(content.message).toContain('Run a program on your computer with everything you can do on it')
    expect(content.detail).toContain('not limited by Orivon')
  })
})
