import { describe, expect, it } from 'vitest'
import { neutralMark } from '../../browsing/page-mark.js'
import type { PageMark } from '../../browsing/page-mark.js'
import { readMarkCard } from '../../../trust/mark-card.js'
import { readDraw } from '../../../trust/mark-draw.js'
import { askedOutcome, cardOf, drawOf, gradedLabel, neutralOutcome, pageOf, reasonOf, resultOf, wordsOf } from '../mark-display.js'

const AUDITED = { id: 'audited', label: 'Audited', tone: '#0369a1', ink: { light: '#0c4a6e', dark: '#bae6fd' }, icon: undefined, note: undefined }
const WEB3 = { id: 'web3', label: 'Web3', tone: '#7c3aed', ink: { light: '#4c1d95', dark: '#ddd6fe' }, icon: undefined, note: undefined }

const judged = (level: 1 | 2 | 3 | 4, extra: Partial<PageMark> = {}): PageMark =>
  ({ why: 'judged', level, provider: 'Test provider', look: { by: 'Test provider', level, graded: undefined, added: undefined }, warnings: [], ...extra })

describe('resultOf', () => {
  it('maps the judged level to the grade, and names the provider and the mark it added', () => {
    expect(resultOf(judged(1))).toEqual({ graded: 'web2', level: 1, provider: 'Test provider' })
    expect(resultOf(judged(2))).toMatchObject({ graded: 'web25', level: 2 })
    expect(resultOf(judged(3))).toMatchObject({ graded: 'web25', level: 3 })
    expect(resultOf(judged(4, { look: { by: 'Test provider', level: 4, graded: WEB3, added: AUDITED } }))).toEqual({ graded: 'web3', level: 4, provider: 'Test provider', providerMarks: [{ id: 'audited', label: 'Audited' }] })
  })

  it('is Web? and nothing else for every neutral answer no provider warns about, whatever the reason', () => {
    for (const why of ['no-provider', 'names-nothing', 'not-judged', 'not-counted'] as const) {
      expect(Object.entries(resultOf(neutralMark(why)))).toEqual([['graded', 'unscored']])
    }
  })

  it('carries warned: true on a graded verdict a provider warns about, and the rest of the shape as it was', () => {
    const warnings = [{ by: 'Other', kind: 'drainer' as const }]
    expect(resultOf(judged(4, { look: { by: 'Test provider', level: 4, graded: WEB3, added: AUDITED }, warnings }))).toEqual({ graded: 'web3', level: 4, provider: 'Test provider', providerMarks: [{ id: 'audited', label: 'Audited' }], warned: true })
    expect(resultOf(judged(2, { warnings }))).toEqual({ graded: 'web25', level: 2, provider: 'Test provider', warned: true })
    expect(resultOf(judged(1, { warnings }))).toEqual({ graded: 'web2', level: 1, provider: 'Test provider', warned: true })
  })

  it('never carries warned on Web?, whatever the reason it is Web? and though a provider warns, so every neutral reason answers alike', () => {
    const warnings = [{ by: 'Other', kind: 'drainer' as const }]
    for (const why of ['no-provider', 'names-nothing', 'not-judged', 'not-counted'] as const) {
      expect(Object.entries(resultOf(neutralMark(why, warnings)))).toEqual([['graded', 'unscored']])
    }
  })

  it('leaves warned out, rather than false, when no provider warns', () => {
    expect(Object.keys(resultOf(judged(4)))).not.toContain('warned')
    expect(Object.keys(resultOf(neutralMark('not-judged')))).not.toContain('warned')
  })
})

describe('drawOf', () => {
  it('draws the graded mark the level gives, in the provider\'s look, and marks a warning with the "!"', () => {
    const draw = drawOf(3, 7, askedOutcome(judged(4, { look: { by: 'Test provider', level: 4, graded: WEB3, added: AUDITED }, warnings: [{ by: 'Other', kind: 'phishing' }] })), true)
    expect(draw).toMatchObject({ slot: 3, v: 7, mark: 'web3', warned: true })
    expect(draw.look?.added?.label).toBe('Audited')
    expect(draw.result).toEqual({ graded: 'web3', level: 4, provider: 'Test provider', providerMarks: [{ id: 'audited', label: 'Audited' }], warned: true })
    expect(readDraw(JSON.parse(JSON.stringify(draw)))?.slot).toBe(3)
  })

  it('draws Web2 for a judged Level 1, never Web?', () => {
    expect(drawOf(0, 1, askedOutcome(judged(1)), true)).toMatchObject({ mark: 'web2', result: { graded: 'web2', level: 1 } })
  })

  it('draws the neutral Web? with no result and no provider for an element without the grant, whatever was asked before', () => {
    const draw = drawOf(0, 1, askedOutcome(judged(4, { warnings: [{ by: 'P', kind: 'phishing' }] })), false)
    expect(draw).toMatchObject({ mark: 'unscored', warned: false, look: undefined, result: undefined })
    expect(draw.words).not.toContain('Test provider')
  })

  it('draws a neutral outcome Web? with an empty result a granted page reads', () => {
    for (const reason of ['over-cap', 'over-allowance', 'names-nothing', 'not-judged'] as const) {
      expect(drawOf(0, 1, neutralOutcome(reason), true)).toMatchObject({ mark: 'unscored', result: { graded: 'unscored' } })
    }
  })

  it('draws the "!" on a neutral mark a provider warned about, and the result is the one every Web? answers', () => {
    const draw = drawOf(0, 1, askedOutcome(neutralMark('not-counted', [{ by: 'P', kind: 'malware' }])), true)
    expect(draw).toMatchObject({ mark: 'unscored', warned: true })
    expect(draw.result).toEqual(drawOf(0, 1, askedOutcome(neutralMark('not-judged')), true).result)
    expect(Object.entries(draw.result ?? {})).toEqual([['graded', 'unscored']])
  })

  it('reads warned in the result exactly when a graded mark draws the "!", over every mark a granted page may be given', () => {
    const warnings = [{ by: 'P', kind: 'phishing' as const }]
    const pages = [judged(1), judged(4, { warnings }), judged(2, { warnings }), neutralMark('not-judged'), neutralMark('not-judged', warnings), neutralMark('not-counted', warnings), neutralMark('no-provider')]
    for (const page of pages) {
      const draw = drawOf(0, 1, askedOutcome(page), true)
      expect(draw.result?.warned === true).toBe(draw.warned && draw.mark !== 'unscored')
      expect(draw.result?.warned === undefined || draw.result.warned === true).toBe(true)
      expect(readDraw(JSON.parse(JSON.stringify(draw)))?.result).toEqual(draw.result)
    }
  })

  it('carries no warned for a bound that kept the lookup from asking, which no provider warned about', () => {
    for (const reason of ['over-cap', 'over-allowance', 'names-nothing', 'not-judged', 'no-grant', 'standard-off'] as const) {
      const draw = drawOf(0, 1, neutralOutcome(reason), true)
      expect(draw.warned).toBe(false)
      expect(Object.keys(draw.result ?? {})).toEqual(['graded'])
    }
  })

  it('reads nothing, and draws no "!", for a page without the grant, whatever the providers said', () => {
    const draw = drawOf(0, 1, askedOutcome(judged(3, { warnings: [{ by: 'P', kind: 'phishing' }] })), false)
    expect(draw).toMatchObject({ warned: false, result: undefined })
  })
})

describe('the words', () => {
  it('name the provider and the level for a judged mark, and the provider\'s own label', () => {
    expect(wordsOf(judged(3))).toBe('Web2.5: judged Level 3 by Test provider. Press for details')
    expect(wordsOf(judged(4, { look: { by: 'Test provider', level: 4, graded: { ...WEB3, label: 'Web3+' }, added: AUDITED } }))).toBe('Web3+ (Web3): judged Level 4 by Test provider, marked Audited. Press for details')
    expect(gradedLabel(judged(4, { look: { by: 'P', level: 4, graded: { ...WEB3, label: 'Web3+' }, added: undefined } }))).toBe('Web3+')
  })

  it('name the browser\'s word for the grade beside the provider\'s, and only when the two differ', () => {
    const restyled = (level: 1 | 2 | 3 | 4, label: string): PageMark => judged(level, { look: { by: 'Test provider', level, graded: { ...WEB3, label }, added: undefined } })
    expect(wordsOf(restyled(1, 'Legacy'))).toBe('Legacy (Web2): judged Level 1 by Test provider. Press for details')
    expect(wordsOf(restyled(3, 'Half'))).toBe('Half (Web2.5): judged Level 3 by Test provider. Press for details')
    expect(wordsOf(restyled(1, 'Web2'))).toBe('Web2: judged Level 1 by Test provider. Press for details')
    expect(drawOf(0, 1, askedOutcome(restyled(1, 'Legacy')), true).words).toBe('Legacy (Web2): judged Level 1 by Test provider. Press for details')
  })

  it('say Web? names no judging provider, and add the warning, named', () => {
    expect(wordsOf(neutralMark('not-judged'))).toBe('Web?: no Web3 Score provider has judged this. Press for details')
    expect(wordsOf(neutralMark('not-judged', [{ by: 'Guard', kind: 'drainer' }]))).toContain('Warning: wallet drainer (Guard)')
  })
})

describe('reasonOf and pageOf', () => {
  it('give the reason a mark is neutral, for the report alone', () => {
    expect(reasonOf(askedOutcome(judged(2)))).toBeUndefined()
    expect(reasonOf(askedOutcome(neutralMark('not-counted')))).toBe('not-counted')
    expect(reasonOf(neutralOutcome('over-cap'))).toBe('over-cap')
    expect(pageOf(neutralOutcome('no-grant'))).toMatchObject({ level: null, provider: null, warnings: [] })
  })
})

describe('cardOf', () => {
  it('names the subject, the provider, the placing origin and each warning, and reads again as a card', () => {
    const card = cardOf('ipfs://bafy', 'https://shop.example', true, askedOutcome(judged(3, { warnings: [{ by: 'Guard', kind: 'phishing' }] })), false)
    expect(card).toMatchObject({ subject: 'ipfs://bafy', origin: 'https://shop.example', graded: 'web25', level: 3, provider: 'Test provider', why: 'judged', placedUnprotected: false })
    expect(card.warnings).toEqual(['Warning from Guard: phishing'])
    expect(readMarkCard(JSON.parse(JSON.stringify(card)))).toBeDefined()
  })

  it('opens for a neutral mark too, and says the placing page was unprotected when it was', () => {
    const card = cardOf('nothing here', 'http://plain.example', true, askedOutcome(neutralMark('names-nothing')), true)
    expect(card).toMatchObject({ graded: 'unscored', level: null, provider: null, why: 'names-nothing', placedUnprotected: true })
  })

  it('names no provider and lists no warning for a page without the grant, and says why', () => {
    const card = cardOf('ipfs://bafy', 'https://shop.example', false, askedOutcome(judged(4, { warnings: [{ by: 'Guard', kind: 'phishing' }] })), false)
    expect(card).toMatchObject({ graded: 'unscored', provider: null, why: 'no-grant', warnings: [] })
  })

  it('says Web3 Score is turned off for a page that holds the grant, with the same neutral mark and no provider', () => {
    const card = cardOf('ipfs://bafy', 'https://shop.example', true, neutralOutcome('standard-off'), false)
    expect(card).toMatchObject({ graded: 'unscored', level: null, provider: null, why: 'standard-off', warnings: [] })
    expect(readMarkCard(JSON.parse(JSON.stringify(card)))).toMatchObject({ why: 'standard-off' })
  })

  it('shows a hostile subject safely: reordering and invisible characters replaced, a long one cut', () => {
    const card = cardOf('ipfs://‮bafy\u0000x y', 'https://a.example', true, neutralOutcome('not-judged'), false)
    expect(card.subject).toBe('ipfs://�bafy�x�y')
    const long = cardOf('a'.repeat(2048), 'https://a.example', true, neutralOutcome('not-judged'), false).subject
    expect(Array.from(long)).toHaveLength(240)
    expect(long.endsWith('…')).toBe(true)
    expect(readMarkCard(JSON.parse(JSON.stringify(cardOf('‮', 'https://a.example', true, neutralOutcome('not-judged'), false))))).toBeDefined()
  })

  it('lists at most the warnings the card holds', () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ by: `P${String(index)}`, kind: 'other' as const }))
    expect(cardOf('x', 'https://a.example', true, askedOutcome(neutralMark('not-judged', many)), false).warnings).toHaveLength(6)
  })
})
