import { describe, expect, it } from 'vitest'
import type { CodeUseRow } from '../../main/permissions/site-uses.js'
import { summaryWords, switchLabel, usesOn } from '../site-info/uses-model.js'

// The words of the Uses page; the DOM is covered by the end-to-end spec that switches a use off and on.

const row = (patch: Partial<CodeUseRow> = {}): CodeUseRow => ({ code: 'ETH_NET_0_1', group: 'read', icon: 'code-network', words: 'Ethereum network (read)', tag: 'ETH_NET_0_1', provider: 'Helios (this computer)', duration: 'remembered', on: true, ...patch })

describe('the row on the main page', () => {
  it('counts the things the site uses, in the singular for one', () => {
    expect(summaryWords(1)).toBe('Uses 1 thing from your browser')
    expect(summaryWords(3)).toBe('Uses 3 things from your browser')
  })

  it('says it uses nothing once every row was switched off, and counts only the rows that are on', () => {
    expect(usesOn([row(), row({ on: false }), row({ group: 'broadcast' })])).toBe(2)
    expect(summaryWords(usesOn([row({ on: false })]))).toBe('Uses nothing from your browser')
  })
})

describe('the name of a switch', () => {
  it('is the words and the code, and says when it lasts for this visit only', () => {
    expect(switchLabel(row())).toBe('Ethereum network (read), ETH_NET_0_1')
    expect(switchLabel(row({ duration: 'this-time' }))).toBe('Ethereum network (read), ETH_NET_0_1, only this time')
  })
})
