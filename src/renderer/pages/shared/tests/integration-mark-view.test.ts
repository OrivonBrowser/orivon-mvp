import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationMark } from '../../../../trust/integration-mark.js'
import type { MarkStyle, ProviderLook } from '../../../../trust/provider-look.js'
import { FakeNode } from '../../../tests/fake-dom.js'
import { markChips, showMark } from '../integration-mark-view.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the chips were painted with.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const style = (id: string, label: string): MarkStyle => ({ id, label, tone: '#7c3aed', ink: { light: '#4c1d95', dark: '#ddd6fe' }, icon: undefined, note: undefined })
const look = (level: 1 | 2 | 3 | 4, extra: Partial<ProviderLook> = {}): ProviderLook => ({ by: 'Attila', level, graded: undefined, added: undefined, ...extra })
const drawn = (value: unknown): FakeNode[] => markChips(value) as unknown as FakeNode[]

describe('markChips: the mark an integration wears', () => {
  it.each([
    [4, 'Web3'],
    [3, 'Web2.5'],
    [2, 'Web2.5'],
    [1, 'Web2']
  ] as const)('draws the level %s the provider gave as %s, with its words as the name', (level, label) => {
    const mark: IntegrationMark = { level, by: 'Attila' }
    const [chip, ...rest] = drawn(mark)
    expect(rest).toEqual([])
    expect(chip?.textContent).toBe(label)
    expect(chip?.dataset['mark']).toBe(label)
    expect(chip?.classes.has('web3-mark')).toBe(true)
    expect(chip?.getAttribute('role')).toBe('img')
    expect(chip?.getAttribute('aria-label')).toBe(`Integration level ${String(level)} (${label}), judged by Attila`)
    expect(chip?.title).toBe(chip?.getAttribute('aria-label'))
  })

  it('draws Web? with the sentence for an integration no provider has judged', () => {
    const [chip] = drawn({ level: null, why: 'no-score' })
    expect(chip?.textContent).toBe('Web?')
    expect(chip?.dataset['mark']).toBe('Web?')
    expect(chip?.getAttribute('aria-label')).toBe('No Web3 Score provider has judged this integration')
    expect(chip?.title).toBe('No Web3 Score provider has judged this integration')
  })

  it('puts the red "!" on a mark whose integration a provider warns of, judged or not', () => {
    expect(drawn({ level: 4, by: 'Attila', warning: 'Warning: malware (Attila)' })[0]?.dataset['warned']).toBe('true')
    expect(drawn({ level: null, why: 'no-score', warning: 'Warning: drainer (Kann)' })[0]?.dataset['warned']).toBe('true')
    expect(drawn({ level: 4, by: 'Attila' })[0]?.dataset['warned']).toBeUndefined()
  })

  it('dresses the graded mark in the provider\'s look, and names the provider in the title all the same', () => {
    const [chip] = drawn({ level: 4, by: 'Attila', look: look(4, { graded: style('web3', 'Trusted') }) })
    expect(chip?.dataset['look']).toBe('web3')
    expect(chip?.style.props.get('--tone')).toBe('#7c3aed')
    expect(chip?.textContent).toBe('Trusted')
    expect(chip?.title).toBe('Integration level 4 (Web3), judged by Attila (its mark: Trusted)')
  })

  it('draws the mark the provider added as a chip beside the graded one, named after the provider', () => {
    const [graded, added] = drawn({ level: 3, by: 'Attila', look: look(3, { added: style('audited', 'Audited') }) })
    expect(graded?.dataset['look']).toBeUndefined()
    expect(graded?.textContent).toBe('Web2.5')
    expect(added?.hidden).toBe(false)
    expect(added?.dataset['look']).toBe('audited')
    expect(added?.getAttribute('aria-label')).toBe('Audited, a mark from Attila')
  })

  it('draws nothing for a value that is not a mark, and none of the provider\'s look that was altered on the way', () => {
    expect(drawn(undefined)).toEqual([])
    expect(drawn({ level: 9, by: 'Attila' })).toEqual([])
    const [chip, ...rest] = drawn({ level: 4, by: 'Attila', look: look(4, { graded: { ...style('web3', 'Trusted'), tone: 'red' } }) })
    expect(rest).toEqual([])
    expect(chip?.dataset['look']).toBeUndefined()
    expect(chip?.textContent).toBe('Web3')
  })
})

describe('showMark: the mark of a row that lives across redraws', () => {
  const slot = (): FakeNode => new FakeNode('span')

  it('draws the chips in the slot and shows it', () => {
    const where = slot()
    showMark(where as unknown as HTMLElement, { level: 4, by: 'Attila', look: look(4, { added: style('audited', 'Audited') }) })
    expect(where.kids.map((kid) => kid.textContent)).toEqual(['Web3', 'Audited'])
    expect(where.hidden).toBe(false)
  })

  it('keeps the chips it drew while the mark is the same, and draws them again when a verdict changes it', () => {
    const where = slot()
    showMark(where as unknown as HTMLElement, { level: null, why: 'asking' })
    const [first] = where.kids
    showMark(where as unknown as HTMLElement, { level: null, why: 'asking' })
    expect(where.kids[0]).toBe(first)
    showMark(where as unknown as HTMLElement, { level: 3, by: 'Attila' })
    expect(where.kids).toHaveLength(1)
    expect(where.kids[0]).not.toBe(first)
    expect(where.kids[0]?.textContent).toBe('Web2.5')
  })

  it('empties and hides the slot of a row that has no mark, or whose mark is not one', () => {
    const where = slot()
    showMark(where as unknown as HTMLElement, { level: 4, by: 'Attila' })
    showMark(where as unknown as HTMLElement, undefined)
    expect(where.kids).toEqual([])
    expect(where.hidden).toBe(true)
    showMark(where as unknown as HTMLElement, { level: 4, by: 'Attila' })
    expect(where.hidden).toBe(false)
    showMark(where as unknown as HTMLElement, { level: 9, by: 'Attila' })
    expect(where.kids).toEqual([])
    expect(where.hidden).toBe(true)
  })
})
