import { describe, expect, it } from 'vitest'
import { DELIVERY_LABELS, levelLabel } from '../site-info/web3-view.js'

// The rung lists are drawn with the DOM, which this directory has no harness for: the words they use are pure and tested here.

describe('the Level 1 rung', () => {
  it('reads Unprotected for a page loaded over plain HTTP, and Web2 otherwise', () => {
    expect(levelLabel(1, true)).toMatch(/^Standard website \(Unprotected\)/)
    expect(levelLabel(1, false)).toBe('Standard website (Web2)')
  })

  it('leaves the other levels alone', () => {
    expect(levelLabel(2, true)).toBe(levelLabel(2, false))
    expect(levelLabel(4, true)).toBe(levelLabel(4, false))
  })
})

describe('the Connection rung that names a proven .eth name', () => {
  it('says its content is checked against the name\'s CID or DDOC tree', () => {
    expect(DELIVERY_LABELS[1]).toContain('CID or DDOC tree')
  })
})
