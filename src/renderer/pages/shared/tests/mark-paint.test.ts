import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarkStyle, ProviderLook } from '../../../../trust/provider-look.js'
import { FakeNode } from '../../../tests/fake-dom.js'
import { badgeName, paintMark } from '../mark-paint.js'

beforeEach(() => {
  vi.stubGlobal('document', {
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const style = (label: string, overrides: Partial<MarkStyle> = {}): MarkStyle =>
  ({ id: 'legacy', label, tone: '#475569', ink: { light: '#1e293b', dark: '#e2e8f0' }, icon: undefined, note: undefined, ...overrides })
const lookOf = (label: string, level: 1 | 2 | 3 | 4 = 1): ProviderLook => ({ by: 'Provider P', level, graded: style(label), added: undefined })
const mark = (): HTMLElement => new FakeNode('span') as unknown as HTMLElement

// Every surface that draws a graded mark through paintMark (the site info, the Web3 Score card, the mark card, the payment sheet and
// the question badges) names the provider's word and the browser's word for the grade in the mark's title.
describe('paintMark: the title of a graded mark in a provider\'s own word', () => {
  it('names the browser\'s grade word beside the provider\'s', () => {
    const el = mark()
    paintMark(el, 1, false, false, false, lookOf('Legacy'))
    expect(el.textContent).toBe('Legacy')
    expect(el.title).toBe('Legacy (Web2), a mark from Provider P')
  })

  it('is an image a screen reader hears the grade word of, on the card, the site info and the badges', () => {
    const el = mark()
    paintMark(el, 1, false, false, false, lookOf('Legacy'))
    expect(el.getAttribute('role')).toBe('img')
    expect(el.getAttribute('aria-label')).toBe('Legacy (Web2), a mark from Provider P')
  })

  it('leaves the button of the address bar its own name', () => {
    const button = new FakeNode('button') as unknown as HTMLElement
    button.setAttribute('aria-label', 'Website level 1 (Web2). What the Web3 Score levels mean')
    paintMark(button, 1, false, false, false, lookOf('Legacy'))
    expect(button.getAttribute('role')).toBeNull()
    expect(button.getAttribute('aria-label')).toBe('Website level 1 (Web2). What the Web3 Score levels mean')
  })

  it.each([[1, 'Web2'], [2, 'Web2.5'], [3, 'Web2.5'], [4, 'Web3']] as const)('names the grade word of Level %i, %s', (level, grade) => {
    const el = mark()
    paintMark(el, level, false, false, false, lookOf('Mine', level))
    expect(el.title).toBe(`Mine (${grade}), a mark from Provider P`)
  })

  it('names the grade once when the provider\'s label is the grade\'s own word', () => {
    const el = mark()
    paintMark(el, 4, false, false, false, lookOf('Web3', 4))
    expect(el.title).toBe('Web3, a mark from Provider P')
  })

  it.each([['Web?', 2, true, false], ['Unprotected', 1, false, true]] as const)('draws %s as Orivon\'s own, with no title of the provider\'s', (_word, level, unscored, unprotected) => {
    const el = mark()
    paintMark(el, level, unscored, unprotected, false, lookOf('Legacy', level))
    expect(el.title).toBe('')
  })
})

describe('badgeName: the accessible name of a Web3 Score badge', () => {
  it('is the level and the provider when the provider draws the mark as Orivon does', () => {
    expect(badgeName(4, 'Attila', undefined)).toBe('Web3 Score level 4, judged by Attila')
    expect(badgeName(4, 'Attila', lookOf('Web3', 4))).toBe('Web3 Score level 4, judged by Attila')
    expect(badgeName(4, 'Attila', { by: 'Attila', level: 4, graded: undefined, added: style('Audited') })).toBe('Web3 Score level 4, judged by Attila')
    expect(badgeName(2, undefined, undefined)).toBe('Web3 Score level 2')
  })

  it('names the browser\'s word for the grade and the provider\'s word for it when they differ', () => {
    expect(badgeName(1, 'Attila', lookOf('Legacy'))).toBe('Web3 Score level 1 (Web2), judged by Attila (its mark: Legacy)')
    expect(badgeName(3, 'Attila', lookOf('Half', 3))).toBe('Web3 Score level 3 (Web2.5), judged by Attila (its mark: Half)')
  })

  it('says the grade even when no provider is named', () => {
    expect(badgeName(1, undefined, lookOf('Legacy'))).toBe('Web3 Score level 1 (Web2)')
  })

  it('says a level nobody rated plainly', () => {
    expect(badgeName(null, undefined, undefined)).toBe('Web3 Score: not rated')
  })
})
