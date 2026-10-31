import { describe, expect, it } from 'vitest'
import type { CodeUseRow } from '../../main/permissions/site-uses.js'
import { addLabel, bringsWords, notAddedWords, summaryWords, switchLabel, usesOn } from '../site-info/uses-model.js'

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

describe('the words of what a site brings', () => {
  it('counts the integrations on the main page\'s row for a site that uses nothing yet', () => {
    expect(bringsWords(1)).toBe('Brings 1 integration of its own')
    expect(bringsWords(3)).toBe('Brings 3 integrations of its own')
  })

  it('counts the widgets apart from the integrations, since a widget is not one', () => {
    expect(bringsWords(0, 1)).toBe('Brings 1 widget of its own')
    expect(bringsWords(0, 2)).toBe('Brings 2 widgets of its own')
    expect(bringsWords(1, 2)).toBe('Brings 1 integration and 2 widgets of its own')
  })

  it('names the integration and its type on the button for a screen reader', () => {
    expect(addLabel({ id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: true })).toBe('Add to browser: Site score, Web3 Score')
  })

  it('names the code and where it runs on the button of a row that runs on the site alone', () => {
    expect(addLabel({ id: 'price', name: 'Price feed', typeWords: 'network node', addable: true, onTheFly: { code: 'BTC_PRICE_0_1' } })).toBe('Add to browser: Price feed, BTC_PRICE_0_1, runs only on this site')
  })

  it('says why an integration was not added in the install\'s words, or the browser\'s own', () => {
    expect(notAddedWords('Site score', 'This score provider did not answer.')).toBe('Site score was not added. This score provider did not answer.')
    expect(notAddedWords('Site score', undefined)).toBe('Site score was not added. Orivon could not add it.')
  })
})
