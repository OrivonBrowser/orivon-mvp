import { describe, expect, it } from 'vitest'
import { providerCountWords, providersFoot, scoreProviders } from '../scores-model.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from '../types.js'

function provider (id: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'web3-score', type: 'web3-score', name: id.toUpperCase(), builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

const GROUP: IntegrationGroup = { type: 'web3-score', key: 'web3-score', kind: 'ordered', keepsDefault: false, heading: null, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }
const snapshot = (rows: IntegrationRow[]): Snapshot => ({ rows, groups: [GROUP], gaps: [] })

describe('the providers of the Scores page', () => {
  it('are the Web3 Score rows in the person\'s order, and no other type\'s', () => {
    const rows = [provider('b', 1), provider('a', 0), { ...provider('x', 0), type: 'catalogue' as const, key: 'catalogue' }]
    expect(scoreProviders(snapshot(rows)).map((row) => row.id)).toEqual(['a', 'b'])
  })

  it('count in words, with the page\'s own number', () => {
    expect(providerCountWords(snapshot([]))).toBe('No providers')
    expect(providerCountWords(snapshot([provider('a', 0)]))).toBe('One provider')
    expect(providerCountWords(snapshot([provider('a', 0), provider('b', 1), provider('c', 2)]))).toBe('3 providers')
  })
})

describe('the line under the providers', () => {
  it('says a single provider has nothing to put in order, and what turning it off does', () => {
    expect(providersFoot([provider('a', 0)])).toBe('This kind has one provider, so there is nothing to put in order. Turn it off and no site gets a verdict from a provider.')
  })

  it('says a single provider that is off has already left every site without a verdict', () => {
    expect(providersFoot([provider('a', 0, { state: 'off' })])).toBe('This kind has one provider, so there is nothing to put in order. It is off, so no site gets a verdict from a provider.')
    expect(providersFoot([provider('a', 0, { turnedOff: 'revoked' })])).toContain('It is off')
  })

  it('says how several are put in order, and that none is on when none is', () => {
    const order = 'Providers are asked from the top. Drag one by its grip, or press Alt+Up or Alt+Down on it, to put it in another place.'
    expect(providersFoot([provider('a', 0), provider('b', 1, { state: 'off' })])).toBe(order)
    expect(providersFoot([provider('a', 0, { state: 'off' }), provider('b', 1, { state: 'off' })])).toBe(`${order} None is on, so no site gets a verdict from a provider.`)
  })

  it('says nothing when there is no provider', () => {
    expect(providersFoot([])).toBeNull()
  })
})
