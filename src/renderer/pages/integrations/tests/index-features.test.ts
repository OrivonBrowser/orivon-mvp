import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { INDEX } from '../registry.js'

const FEATURES = readFileSync(new URL('../../../../../docs/features.md', import.meta.url), 'utf8')

describe('the features list of the Integrations section of Settings', () => {
  it('names every type the index lists, Health apart, so a reader is not told a type has no place', () => {
    const named = /opens on an index that lists the types[^(]*\(([^)]+)\) and Health/.exec(FEATURES)?.[1]
    const types = (named ?? '').split(/, | and /).filter((words) => words !== '')
    expect(types.length).toBe(INDEX.filter((item) => item !== 'separator' && item.id !== 'health').length)
  })
})
