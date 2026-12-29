import { describe, expect, it } from 'vitest'
import type { MarkCard } from '../../../../trust/mark-card.js'
import { cardOf, verdictWords } from '../view.js'

const CARD: MarkCard = {
  subject: 'ipfs://bafy', origin: 'https://page.example', graded: 'web3', level: 4, provider: 'Test provider',
  look: undefined, why: 'judged', warnings: [], placedUnprotected: false
}

describe('cardOf', () => {
  it('reads the card main sends', () => {
    expect(cardOf({ card: CARD })).toMatchObject({ subject: 'ipfs://bafy', level: 4, provider: 'Test provider', why: 'judged' })
  })

  it.each([['a reply with no card', {}], ['no reply', undefined], ['a card that is not a card', { card: { subject: 4 } }], ['a card with an unknown reason', { card: { ...CARD, why: 'because' } }]])('is null for %s', (_name, reply) => {
    expect(cardOf(reply)).toBeNull()
  })
})

describe('verdictWords', () => {
  it('names the level and the provider that gave it', () => {
    expect(verdictWords(CARD)).toBe('Test provider judged this Level 4.')
  })

  it('names the browser\'s word for the grade when the mark above it is the provider\'s own word', () => {
    const style = { id: 'legacy', label: 'Legacy', tone: '#475569', ink: { light: '#1e293b', dark: '#e2e8f0' }, icon: undefined, note: undefined }
    const word = (label: string): MarkCard => ({ ...CARD, graded: 'web2', level: 1, look: { by: 'Test provider', level: 1, graded: { ...style, label }, added: undefined } })
    expect(verdictWords(word('Legacy'))).toBe('Test provider judged this Level 1 (Web2).')
    expect(verdictWords(word('Web2'))).toBe('Test provider judged this Level 1.')
    expect(verdictWords({ ...word('Legacy'), look: { by: 'Test provider', level: 1, graded: undefined, added: style } })).toBe('Test provider judged this Level 1.')
  })

  it.each([
    ['no-provider', /no Web3 Score provider turned on/],
    ['names-nothing', /no provider can rate/],
    ['not-judged', /No provider you use has judged it/],
    ['not-counted', /not at the address the page named/],
    ['no-grant', /not been allowed to read/],
    ['standard-off', /Web3 Score is turned off in Settings/],
    ['over-cap', /more subjects than Orivon rates at once/],
    ['over-allowance', /asked for ratings too quickly/]
  ] as const)('says why a mark is Web? when the reason is %s', (why, words) => {
    const text = verdictWords({ ...CARD, graded: 'unscored', level: null, provider: null, why })
    expect(text).toMatch(/^No Web3 Score provider has judged this subject\./)
    expect(text).toMatch(words)
  })

  it('treats a judged card that lacks its level as not judged', () => {
    expect(verdictWords({ ...CARD, level: null })).toMatch(/No provider you use has judged it/)
  })
})
