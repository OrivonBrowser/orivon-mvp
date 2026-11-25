import { describe, expect, it } from 'vitest'
import { answererWords, chosenValue, dayWords, defaultChoice, heldBackWords, notAnsweringLine, scoreWords, shortHash, sinceWords, updateLines } from '../entry-words.js'
import type { DetailUse } from '../types.js'

const NOON = new Date(2026, 9, 21, 12, 0).getTime()

const use = (extra: Partial<DetailUse> = {}): DetailUse => ({ code: 'ETH_NET_0_1_READONLY', title: 'Ethereum network', icon: 'code-network', words: 'Ethereum network (read)', optional: false, options: [], changeable: false, ...extra })

describe('the words around the detail of an integration', () => {
  it('says since the clock time for today and the day too for an earlier one', () => {
    expect(sinceWords(new Date(2026, 9, 21, 10, 42).getTime(), NOON)).toBe('since 10:42')
    expect(sinceWords(new Date(2026, 9, 3, 9, 5).getTime(), NOON)).toBe('since 3 Oct 2026, 09:05')
    expect(sinceWords(new Date(2025, 9, 21, 10, 42).getTime(), NOON)).toBe('since 21 Oct 2025, 10:42')
  })

  it('shortens a hash to eight characters', () => {
    expect(shortHash('3fa9c01d77aa51b0c2')).toBe('3fa9c01d')
    expect(dayWords(new Date(2026, 9, 3).getTime())).toBe('3 Oct 2026')
  })

  it('names the version the manifest wrote with the day it was added, and the declaration the person accepted on a line of its own', () => {
    const installedAt = new Date(2026, 9, 3).getTime()
    expect(updateLines({ hash: '3fa9c01d77aa51b0c2', version: '0.1.0', installedAt })).toEqual(['Version 0.1.0 · added 3 Oct 2026', 'Declaration 3fa9c01d'])
  })

  it('says the declaration over the day it was added for a record that kept no version, and never an empty Version', () => {
    const installedAt = new Date(2026, 9, 3).getTime()
    expect(updateLines({ hash: '3fa9c01d77aa51b0c2', installedAt })).toEqual(['Declaration 3fa9c01d', 'Added 3 Oct 2026'])
    expect(updateLines({ hash: '3fa9c01d77aa51b0c2', version: '', installedAt })).toEqual(['Declaration 3fa9c01d', 'Added 3 Oct 2026'])
  })

  it('says a built-in ships with Orivon, whatever else the answer holds', () => {
    expect(updateLines({ installedAt: 1 })).toEqual(['Ships with Orivon'])
    expect(updateLines({ version: '1.0.0', installedAt: 1 })).toEqual(['Ships with Orivon'])
  })

  it('says a newer version of the site is not applied, with the reason, only when one is held back', () => {
    expect(heldBackWords({ hash: 'abcd', installedAt: 1 })).toBeUndefined()
    expect(heldBackWords({ hash: 'abcd', installedAt: 1, heldBack: 'A record is kept.' })).toBe('A newer version of the site is not applied. A record is kept.')
  })

  it('says which row is chosen but not answering, and nothing for a use that has none', () => {
    expect(notAnsweringLine(use())).toBeUndefined()
    expect(notAnsweringLine(use({ notAnswering: 'Spare node' }))).toBe("Spare node is chosen for ETH_NET_0_1_READONLY but is not answering. The browser's order answers it instead.")
  })

  it('words the score, who answers a code, and the first choice of the list', () => {
    expect(scoreWords({ level: 3, by: 'Attila' })).toBe("Site's Web3 Score L3 · Attila")
    expect(answererWords(use({ answeredBy: 'Helios' }))).toBe('Helios')
    expect(answererWords(use())).toBe('No provider yet')
    expect(answererWords(use({ byBrowser: true }))).toBe('Orivon')
    expect(defaultChoice(use({ browserDefault: 'Helios' }))).toBe('Browser default (Helios)')
    expect(defaultChoice(use())).toBe('Browser default')
  })

  it('says who answers a code for this integration alone: the row chosen for it, or the browser default', () => {
    const options = [{ id: 'first', name: 'First node' }, { id: 'spare', name: 'Spare node' }]
    expect(chosenValue(use({ options, browserDefault: 'First node' }))).toBe('Browser default (First node)')
    expect(chosenValue(use({ options, browserDefault: 'First node', chosen: 'spare' }))).toBe('Spare node')
    expect(chosenValue(use({ options: [], chosen: 'gone', notAnswering: 'Gone node' }))).toBe('Gone node')
  })
})
