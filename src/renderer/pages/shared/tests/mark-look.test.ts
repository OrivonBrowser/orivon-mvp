import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarkStyle, ProviderLook } from '../../../../trust/provider-look.js'
import { FakeNode } from '../../../tests/fake-dom.js'
import { lookWords, paintAddedMark, paintLook } from '../mark-look.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the painter set. The painter
// is the last gate before a pixel, so what it refuses matters as much as what it paints.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const style = (overrides: Partial<MarkStyle> = {}): MarkStyle => ({ id: 'web3', label: 'Web3', tone: '#16a34a', ink: { light: '#14532d', dark: '#bbf7d0' }, icon: undefined, note: undefined, ...overrides })
const mark = (): HTMLElement => new FakeNode('span') as unknown as HTMLElement
const props = (el: HTMLElement): Map<string, string> => (el as unknown as FakeNode).style.props
const node = (el: HTMLElement): FakeNode => el as unknown as FakeNode

describe('paintLook: a provider\'s mark on an element', () => {
  it('sets the three custom properties the stylesheet reads, and no other style', () => {
    const el = mark()
    paintLook(el, style(), 'A provider')
    expect([...props(el).entries()]).toEqual([['--tone', '#16a34a'], ['--ink-light', '#14532d'], ['--ink-dark', '#bbf7d0']])
    expect(node(el).dataset['look']).toBe('web3')
    expect(el.textContent).toBe('Web3')
  })

  it('names the provider in the title', () => {
    const el = mark()
    paintLook(el, style({ note: 'Checked by hand.' }), 'A provider')
    expect(el.title).toBe('Web3, a mark from A provider: Checked by hand.')
    expect(lookWords(style(), 'A provider')).toBe('Web3, a mark from A provider')
  })

  it('names the browser\'s word for the grade beside the provider\'s when the label is not the grade\'s', () => {
    const el = mark()
    paintLook(el, style({ label: 'Legacy', note: 'Checked by hand.' }), 'A provider', 'Web2')
    expect(el.title).toBe('Legacy (Web2), a mark from A provider: Checked by hand.')
    expect(lookWords(style({ label: 'Legacy' }), 'A provider', 'Web2')).toBe('Legacy (Web2), a mark from A provider')
  })

  it('does not say a grade twice when the label is the grade\'s own word', () => {
    expect(lookWords(style({ label: 'Web2' }), 'A provider', 'Web2')).toBe('Web2, a mark from A provider')
    expect(lookWords(style(), 'A provider')).toBe('Web3, a mark from A provider')
  })

  it('makes the painted element an image named in the words of its title, grade word included, for a screen reader', () => {
    const el = mark()
    paintLook(el, style({ label: 'Legacy', note: 'Checked by hand.' }), 'A provider', 'Web2')
    expect(el.getAttribute('role')).toBe('img')
    expect(el.getAttribute('aria-label')).toBe('Legacy (Web2), a mark from A provider: Checked by hand.')
    expect(el.getAttribute('aria-label')).toBe(el.title)
  })

  it('leaves a button its own role and name, and takes back what it painted when the next paint has no style', () => {
    const control = new FakeNode('button') as unknown as HTMLElement
    control.setAttribute('aria-label', 'The button\'s own name')
    paintLook(control, style({ label: 'Legacy' }), 'A provider', 'Web2')
    expect(control.title).toBe('Legacy (Web2), a mark from A provider')
    expect(control.getAttribute('role')).toBeNull()
    expect(control.getAttribute('aria-label')).toBe('The button\'s own name')
    paintLook(control, undefined)
    expect(control.getAttribute('aria-label')).toBe('The button\'s own name')

    const el = mark()
    paintLook(el, style({ label: 'Legacy' }), 'A provider', 'Web2')
    paintLook(el, undefined)
    expect(el.getAttribute('role')).toBeNull()
    expect(el.getAttribute('aria-label')).toBeNull()
    expect(el.title).toBe('')
  })

  it('names nothing for a screen reader when no provider is named', () => {
    const el = mark()
    paintLook(el, style({ label: 'Legacy' }))
    expect(el.getAttribute('role')).toBeNull()
    expect(el.getAttribute('aria-label')).toBeNull()
  })

  it('builds the icon with createElementNS on the fixed view box and writes the label as text', () => {
    const el = mark()
    paintLook(el, style({ icon: 'M 12 2 L 22 22 L 2 22 Z', label: '<b>x</b>' }), 'A provider')
    const [svg, label] = node(el).kids
    expect(svg?.tag).toBe('svg')
    expect(svg?.attrs.get('viewBox')).toBe('0 0 24 24')
    expect(svg?.attrs.get('aria-hidden')).toBe('true')
    expect(svg?.kids[0]?.attrs.get('d')).toBe('M 12 2 L 22 22 L 2 22 Z')
    expect(label?.text).toBe('<b>x</b>')
    expect(node(el).dataset['icon']).toBe('true')
  })

  it.each([
    ['a tone that is not #rrggbb', style({ tone: 'red' })],
    ['a tone with a declaration smuggled in', style({ tone: '#16a34a;background:url(//x)' })],
    ['ink with a function in it', style({ ink: { light: 'var(--x)', dark: '#bbf7d0' } })],
    ['dark ink in upper case', style({ ink: { light: '#14532d', dark: '#BBF7D0' } })],
    ['an icon with markup in it', style({ icon: 'M 0 0 L 1 1 "/><script>' })],
    ['an icon past the path limit', style({ icon: 'M 0 0 '.repeat(400) })],
    ['an icon one character past what main writes at most', style({ icon: `M 0 0${' L 1 1'.repeat(170)}` })]
  ])('paints nothing for %s, and leaves the element to its own rule', (_what, bad) => {
    const el = mark()
    el.textContent = 'Web3'
    paintLook(el, bad, 'A provider')
    expect(props(el).size).toBe(0)
    expect(node(el).dataset['look']).toBeUndefined()
    expect(el.title).toBe('')
    expect(el.textContent).toBe('Web3')
  })

  it('paints an icon of exactly the most characters main writes', () => {
    const el = mark()
    paintLook(el, style({ icon: `M 0 0${' L 1 1'.repeat(169)}` }), 'A provider')
    expect(node(el).dataset['icon']).toBe('true')
  })

  it('takes back an earlier paint when the next has no style', () => {
    const el = mark()
    paintLook(el, style({ icon: 'M 0 0 L 1 1 Z' }), 'A provider')
    paintLook(el, undefined)
    expect(props(el).size).toBe(0)
    expect(node(el).dataset['look']).toBeUndefined()
    expect(node(el).dataset['icon']).toBeUndefined()
    expect(el.title).toBe('')
  })

  it('leaves a title that was not its own', () => {
    const el = mark()
    el.title = 'Connection is secure'
    paintLook(el, undefined)
    expect(el.title).toBe('Connection is secure')
  })
})

describe('paintAddedMark: the chip beside the graded mark', () => {
  const look = (added: MarkStyle | undefined): ProviderLook => ({ by: 'A provider', level: 4, graded: undefined, added })

  it('hides the chip when the provider added no mark', () => {
    const chip = mark()
    paintAddedMark(chip, look(undefined))
    expect(chip.hidden).toBe(true)
    paintAddedMark(chip, undefined)
    expect(chip.hidden).toBe(true)
  })

  it('shows the added mark with an accessible name that names the provider', () => {
    const chip = mark()
    paintAddedMark(chip, look(style({ id: 'audited', label: 'Audited' })))
    expect(chip.hidden).toBe(false)
    expect(chip.textContent).toBe('Audited')
    expect(chip.getAttribute('role')).toBe('img')
    expect(chip.getAttribute('aria-label')).toBe('Audited, a mark from A provider')
    expect(props(chip).get('--tone')).toBe('#16a34a')
  })

  it('hides and empties the chip when the style it was given is not drawable, or the next look has none', () => {
    const chip = mark()
    paintAddedMark(chip, look(style({ id: 'audited', label: 'Audited' })))
    paintAddedMark(chip, look(style({ tone: 'nope' })))
    expect(chip.hidden).toBe(true)
    expect(chip.textContent).toBe('')
    expect(chip.getAttribute('aria-label')).toBeNull()
    expect(props(chip).size).toBe(0)
  })
})
