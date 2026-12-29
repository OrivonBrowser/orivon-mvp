import { describe, expect, it } from 'vitest'
import { MAX_LOAD_ROWS, MAX_SOURCE_FAILURES, MAX_SOURCE_ID, MAX_SOURCE_MESSAGE, MAX_SOURCE_NAME } from '../protocol.js'
import { clampRows, clampServedFrom, schemeSourceOf, sourceOf } from '../provenance-limits.js'
import type { SourceFailure } from '../../resolution/records.js'

const failure = (overrides: Partial<SourceFailure> = {}): SourceFailure =>
  ({ source: 'ipfs-node', record: 'ipfs', failure: 'unavailable', sourceFault: false, message: 'did not answer', ...overrides })

describe('clampServedFrom', () => {
  it('returns the same object when everything is within the caps', () => {
    const served = { source: 'ipfs-node', record: 'ipfs' as const, failed: [failure()] }
    expect(clampServedFrom(served)).toBe(served)
  })

  it('cuts a message, a source and the list to the caps main checks a reply against', () => {
    const served = clampServedFrom({
      failed: Array.from({ length: MAX_SOURCE_FAILURES + 5 }, () => failure({ source: 's'.repeat(MAX_SOURCE_ID + 10), message: 'm'.repeat(MAX_SOURCE_MESSAGE + 500) }))
    })
    expect(served.failed).toHaveLength(MAX_SOURCE_FAILURES)
    for (const f of served.failed ?? []) {
      expect(f.source.length).toBeLessThanOrEqual(MAX_SOURCE_ID)
      expect(f.message.length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
    }
  })

  it('keeps a source fault flag and the order of the failures it keeps', () => {
    const served = clampServedFrom({ failed: [failure({ source: 'a', sourceFault: true }), failure({ source: 'b' })] })
    expect(served.failed?.map((f) => [f.source, f.sourceFault])).toEqual([['a', true], ['b', false]])
  })
})

describe('clampRows', () => {
  it('keeps at most MAX_LOAD_ROWS rows and cuts a row id to MAX_SOURCE_ID', () => {
    const rows = clampRows(Array.from({ length: MAX_LOAD_ROWS + 3 }, () => ({ row: 'r'.repeat(MAX_SOURCE_ID + 4), record: 'ipfs' as const })))
    expect(rows).toHaveLength(MAX_LOAD_ROWS)
    expect(rows[0]?.row.length).toBe(MAX_SOURCE_ID)
  })
})

describe('sourceOf', () => {
  it('drops characters a page cannot show from an installed name, so the reply stays valid', () => {
    const installed = { 'https://m.example#a': { type: 'ipfs', name: 'Mirror\u00AD\u061C' } } as never
    expect(sourceOf('https://m.example#a', installed).name).toBe('IPFS Mirror')
  })
})

describe('schemeSourceOf', () => {
  it('names the row by its handle and the integration by its name, from its site when a site offered it', () => {
    expect(schemeSourceOf({ row: 'p0123456789ab', name: 'Fixture Protocol' })).toEqual({ id: 'p0123456789ab', name: 'Fixture Protocol' })
    expect(schemeSourceOf({ row: 'p0123456789ab', name: 'Orivon', site: 'evil.example' })).toEqual({ id: 'p0123456789ab', name: 'Orivon from evil.example' })
  })

  it('holds within the longest name main takes, with the site whole', () => {
    const { name } = schemeSourceOf({ row: 'p0123456789ab', name: 'n'.repeat(64), site: 's'.repeat(100) })
    expect(name.length).toBeLessThanOrEqual(MAX_SOURCE_NAME)
    expect(name.endsWith(` from ${'s'.repeat(100)}`)).toBe(true)
  })
})
