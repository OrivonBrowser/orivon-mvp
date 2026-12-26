import { describe, expect, it } from 'vitest'
import { CARD_SUBJECT_CHARS, CARD_WARNINGS, readMarkCard, subjectForCard } from '../mark-card.js'

const CARD = { subject: 'ipfs://bafy', origin: 'https://shop.example', graded: 'web3', level: 4, provider: 'P', look: undefined, why: 'judged', warnings: ['Warning from G: phishing'], placedUnprotected: false }

describe('readMarkCard', () => {
  it('reads what main writes, after a trip through JSON', () => {
    expect(readMarkCard(JSON.parse(JSON.stringify(CARD)))).toEqual(CARD)
  })

  it('reads a neutral card with no provider and no level', () => {
    expect(readMarkCard({ ...CARD, graded: 'unscored', level: null, provider: null, why: 'no-grant', warnings: [] })).toMatchObject({ graded: 'unscored', level: null, provider: null })
  })

  it('reads the reason a page that holds the grant is Web? while the standard is switched off', () => {
    expect(readMarkCard({ ...CARD, graded: 'unscored', level: null, provider: null, why: 'standard-off', warnings: [] })).toMatchObject({ why: 'standard-off' })
  })

  it.each([
    ['a grade it does not draw', { graded: 'web9' }], ['a reason it does not give', { why: 'because' }], ['a level of 5', { level: 5 }], ['an undefined level', { level: undefined }],
    ['a provider that is not text', { provider: 7 }], ['an origin that is empty', { origin: '' }], ['a subject with a bidirectional override', { subject: 'a‮b' }],
    ['warnings that are not a list', { warnings: 'x' }], ['too many warnings', { warnings: Array.from({ length: CARD_WARNINGS + 1 }, () => 'w') }],
    ['a warning with a control character', { warnings: ['a\u0000'] }], ['an unprotected flag that is not a boolean', { placedUnprotected: 1 }]
  ])('refuses %s', (_name, over) => {
    expect(readMarkCard({ ...CARD, ...over })).toBeUndefined()
  })

  it('refuses a value that is not an object', () => {
    for (const value of [null, undefined, 'x', [], 3]) expect(readMarkCard(value)).toBeUndefined()
  })
})

describe('subjectForCard', () => {
  it('leaves ordinary text alone, spaces included', () => {
    expect(subjectForCard('ipfs://bafy/a b')).toBe('ipfs://bafy/a b')
  })

  it('shows the host that was rated for a web address or a bare name whose text does not begin with it', () => {
    for (const asWritten of ['https://scored.eth/page', 'HTTPS://Scored.eth', 'scored.eth/page', 'scored.eth:443', 'sha256:abcd', 'cid:bafy']) {
      expect(subjectForCard(asWritten)).toBe(asWritten)
    }
    expect(subjectForCard('https://other.eth@scored.eth/page')).toBe('scored.eth')
    expect(subjectForCard('https://other.eth:x@scored.eth')).toBe('scored.eth')
    expect(subjectForCard('other.eth@scored.eth')).toBe('scored.eth')
  })

  it('replaces the characters a person cannot see or that reorder text, and the separators', () => {
    expect(subjectForCard('a‮b​c\u0007d e fㅤg')).toBe('a�b�c�d�e�f�g')
  })

  it('cuts a long subject at a whole character, an emoji included, with an ellipsis', () => {
    const cut = subjectForCard('\u{1f600}'.repeat(CARD_SUBJECT_CHARS + 20))
    expect(Array.from(cut)).toHaveLength(CARD_SUBJECT_CHARS)
    expect(cut.endsWith('…')).toBe(true)
    expect(readMarkCard({ ...CARD, subject: cut })).toBeDefined()
  })
})
