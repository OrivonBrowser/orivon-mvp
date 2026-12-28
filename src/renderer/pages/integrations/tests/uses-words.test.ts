import { describe, expect, it } from 'vitest'
import { notAnsweringLines, notAnsweringWords, usesSegments, usesWords } from '../uses-words.js'
import type { RowUse } from '../types.js'

const browser = (code: string, extra: Partial<RowUse> = {}): RowUse => ({ code, optional: false, via: { kind: 'browser' }, answered: true, ...extra })

describe('what a row says it uses', () => {
  it('names the code when the browser-wide order answers, and the integration when one was named for the row alone', () => {
    expect(usesWords([browser('ETH_NET_0_1_READONLY')])).toBe('Uses ETH_NET_0_1_READONLY')
    expect(usesWords([browser('ETH_NET_0_1_READONLY', { via: { kind: 'integration', id: 'builtin:spare', name: 'Spare node' } })])).toBe('Uses Spare node')
  })

  it('joins several, and says an optional one is used when there is one', () => {
    expect(usesWords([browser('A_0_1'), browser('B_0_1')])).toBe('Uses A_0_1, B_0_1')
    expect(usesWords([browser('BTC_NET_0_1_READONLY', { optional: true, answered: false })])).toBe('Uses BTC_NET_0_1_READONLY when there is one')
    expect(usesWords([browser('ETH_NET_0_1_READONLY'), browser('BTC_NET_0_1_READONLY', { optional: true })])).toBe('Uses ETH_NET_0_1_READONLY, BTC_NET_0_1_READONLY when there is one')
  })

  it('says a code nothing answers is used when there is one, with no warning, while the row works on another family of its uses', () => {
    const uses = [browser('ETH_NET_0_1_READONLY'), browser('BTC_NET_0_1_READONLY', { answered: false, spared: true }), browser('BTC_0_1')]
    expect(usesWords(uses)).toBe('Uses ETH_NET_0_1_READONLY, BTC_NET_0_1_READONLY when there is one, BTC_0_1')
    expect(usesSegments(uses).some((segment) => segment.warn === true)).toBe(false)
  })

  it('marks a needed code nothing answers as a warning, and nothing else', () => {
    expect(usesSegments([browser('ETH_NET_0_1_READONLY', { answered: false })])).toEqual([{ text: 'Uses ' }, { text: 'ETH_NET_0_1_READONLY: nothing answers it', warn: true }])
    expect(usesWords([browser('ETH_NET_0_1_READONLY', { answered: false })])).toBe('Uses ETH_NET_0_1_READONLY: nothing answers it')
    expect(usesSegments([browser('A_0_1', { answered: false }), browser('B_0_1')]).filter((segment) => segment.warn === true)).toHaveLength(1)
    expect(usesSegments([browser('A_0_1')]).some((segment) => segment.warn === true)).toBe(false)
  })

  it('says nothing for a row that uses nothing', () => {
    expect(usesSegments([])).toEqual([])
    expect(usesWords([])).toBe('')
  })

  it('names the chosen row that is not answering, beside the code it was chosen for', () => {
    expect(notAnsweringWords('Spare node', 'ETH_NET_0_1_READONLY')).toBe('Spare node is chosen for ETH_NET_0_1_READONLY but is not answering')
    expect(notAnsweringLines([browser('ETH_NET_0_1_READONLY', { notAnswering: 'Spare node' }), browser('A_0_1')])).toEqual(['Spare node is chosen for ETH_NET_0_1_READONLY but is not answering'])
  })
})
