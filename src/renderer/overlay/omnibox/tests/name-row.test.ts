import { describe, expect, it } from 'vitest'
import { asRowsMessage } from '../rows.js'

describe('a row that offers a name', () => {
  it('is taken by the dropdown page', () => {
    const row = { kind: 'name', title: 'alice@place', address: '', favicon: null, meta: 'Open with Places', match: [], addressMatch: [] }
    expect(asRowsMessage({ seq: 1, rev: 0, selected: 0, rows: [row] })?.rows).toEqual([row])
  })
})
