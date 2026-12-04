import { describe, expect, it } from 'vitest'
import { hostCostWords, withHostCosts } from '../host-cost-notes.js'
import type { PageList } from '../page-rows.js'

const list = (notes: Record<string, string | undefined>): PageList => ({
  rows: Object.entries(notes).map(([id, note]) => ({ id, key: 'k', ...(note === undefined ? {} : { note }) }) as never),
  groups: [],
  gaps: []
})

describe('what a row says of its integration\'s background host', () => {
  const entries = [{ id: 'a', principal: 'integration:https://a.example#node' }, { id: 'b', principal: 'integration:https://b.example#node' }, { id: 'builtin' }] as never
  const costOf = (principal: string): number | undefined => principal === 'integration:https://a.example#node' ? 32 : undefined

  it('says it runs in the background and what it costs, on the row of an integration whose host is in the background pool', () => {
    const costed = withHostCosts(list({ a: undefined, b: undefined, builtin: undefined }), entries, costOf)
    expect(costed.rows.map((row) => row.note)).toEqual([hostCostWords(32), undefined, undefined])
    expect(hostCostWords(32)).toBe('Runs in the background, about 32 MB')
  })

  it('keeps the note a row already had and adds the cost after it', () => {
    const costed = withHostCosts(list({ a: 'Keys on a device' }), entries, costOf)
    expect(costed.rows[0]?.note).toBe('Keys on a device · Runs in the background, about 32 MB')
  })

  it('leaves a row with no principal, or none in the background pool, as it was', () => {
    const rows = list({ b: 'kept', builtin: undefined })
    expect(withHostCosts(rows, entries, costOf).rows).toEqual(rows.rows)
  })
})
