import { describe, expect, it } from 'vitest'
import type { CodeUseRow } from '../../main/permissions/site-uses.js'
import type { BudgetRow } from '../../main/standards/budget-rows.js'
import { STANDARD_OFF_WORDS } from '../pages/shared/grant-rows.js'
import { addedLabel, addLabel, ADDED_LABEL, BUDGET_NOT_SET, bringsWords, budgetKeyOf, budgetShown, notAddedWords, ONCE_BUDGET_WORDS, OPEN_LABEL, openLabel, summaryWords, switchLabel, usesOn } from '../site-info/uses-model.js'

// The words of the Uses page; the DOM is covered by the end-to-end spec that switches a use off and on.

const row = (patch: Partial<CodeUseRow> = {}): CodeUseRow => ({ code: 'ETH_NET_0_1', group: 'read', icon: 'code-network', words: 'Ethereum network (read)', tag: 'ETH_NET_0_1', provider: 'Helios (this computer)', duration: 'remembered', on: true, risk: 'low', ...patch })

describe('the row on the main page', () => {
  it('counts the things the site uses, in the singular for one', () => {
    expect(summaryWords(1)).toBe('Uses 1 thing from your browser')
    expect(summaryWords(3)).toBe('Uses 3 things from your browser')
  })

  it('says it uses nothing once every row was switched off, and counts only the rows that are on', () => {
    expect(usesOn([row(), row({ on: false }), row({ group: 'broadcast' })])).toBe(2)
    expect(summaryWords(usesOn([row({ on: false })]))).toBe('Uses nothing from your browser')
  })

  it('does not count a row of a standard switched off in Settings, which serves nothing', () => {
    expect(usesOn([row(), row({ standardOff: true }), row({ group: 'broadcast', standardOff: true })])).toBe(1)
    expect(summaryWords(usesOn([row({ standardOff: true })]))).toBe('Uses nothing from your browser')
  })
})

describe('the name of a switch', () => {
  it('is the words and the code, and says when it lasts for this visit only', () => {
    expect(switchLabel(row())).toBe('Ethereum network (read), ETH_NET_0_1')
    expect(switchLabel(row({ duration: 'this-time' }))).toBe('Ethereum network (read), ETH_NET_0_1, only this time')
  })

  it('says when the standard of the row is off in Settings', () => {
    expect(STANDARD_OFF_WORDS).toBe('Off in Standards')
    expect(switchLabel(row({ standardOff: true }))).toBe('Ethereum network (read), ETH_NET_0_1, off in standards')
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

  it('says Added in place of the button, and names the integration and its type for a screen reader as the button did', () => {
    expect(ADDED_LABEL).toBe('Added')
    expect(addedLabel({ id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: false, added: true })).toBe('Added: Site score, Web3 Score')
  })

  it('names the integration on the Open link of an added row, which leads to its card in Integrations', () => {
    expect(OPEN_LABEL).toBe('Open')
    expect(openLabel({ id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: false, added: true })).toBe('Open Site score in Integrations')
  })

  it('says why an integration was not added in the install\'s words, or the browser\'s own', () => {
    expect(notAddedWords('Site score', 'This score provider did not answer.')).toBe('Site score was not added. This score provider did not answer.')
    expect(notAddedWords('Site score', undefined)).toBe('Site score was not added. Orivon could not add it.')
  })
})

describe('the daily budget of a row', () => {
  const budget: BudgetRow = { code: 'LLM_0_1', group: 'respond', words: 'AI model (respond)', unit: 'tokens', budget: 200_000, used: 31_250, refused: 0, usage: '31,250 of 200,000 tokens used today', after: 'tokens a day', min: 1, max: 1_000_000_000 }
  const metered = (patch: Partial<CodeUseRow> = {}): CodeUseRow => row({ code: 'LLM_0_1', group: 'respond', budget, ...patch })

  it('is a box to change for a metered group the site holds for good', () => {
    expect(budgetShown(metered())).toBe('box')
  })

  it('is the day\'s use alone for a group given only this time, since nothing is kept to change', () => {
    expect(budgetShown(metered({ duration: 'this-time' }))).toBe('use')
  })

  it('is nothing for a row that is not metered, and for a row switched off in this popup', () => {
    expect(budgetShown(row())).toBeUndefined()
    expect(budgetShown(metered({ on: false }))).toBeUndefined()
  })

  it('names the row by its code and group, so the keyboard comes back to its box', () => {
    expect(budgetKeyOf(metered())).toBe('LLM_0_1\nrespond')
    expect(budgetKeyOf(metered({ group: 'models' }))).not.toBe(budgetKeyOf(metered()))
  })

  it('says in words that a limit given only this time is not kept, and that a refused change did not happen', () => {
    expect(ONCE_BUDGET_WORDS).toBe('Only this time, so this limit is not kept.')
    expect(BUDGET_NOT_SET).toBe('The daily limit was not changed.')
  })
})
