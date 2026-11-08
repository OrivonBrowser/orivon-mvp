import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { QUALIFIER_CLASS, withQualifier } from '../provider-name-view.js'

describe('withQualifier', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => new FakeNode(tag),
      createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('is the line alone when it holds no qualifier', () => {
    expect(withQualifier('L4 \u00b7 Attila')).toEqual(['L4 \u00b7 Attila'])
  })

  it('puts the qualifier, and the bracket that closes a line after it, in a node of its own', () => {
    const [before, qualifier, ...rest] = withQualifier('Operation L4 (Orivon (as it names itself))')
    expect(before).toBe('Operation L4 (Orivon ')
    expect(rest).toEqual([])
    expect((qualifier as unknown as FakeNode).className).toBe(QUALIFIER_CLASS)
    expect((qualifier as unknown as FakeNode).textContent).toBe('(as it names itself))')
  })
})

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

/** The declarations of every rule of `css` whose selector list names `selector`. */
function declarationsOf (css: string, selector: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((rule) => (rule[1] as string).split(',').some((one) => one.trim().endsWith(selector))).map((rule) => (rule[2] as string).trim())
}

describe.each([
  ['the question panel', '../../../overlay/question/question.css', ['.q-badge', '.q-head']],
  ['the confirmation sheet', '../../../overlay/confirm-sheet/confirm-sheet.css', ['.cs-badge', '.cs-op', '.cs-asker']]
])('the stylesheet of %s: a provider\'s name gives way to the width of the panel', (_name, path, selectors) => {
  const css = read(path)

  it.each(selectors)('lets %s break its words, never keeps them on one line', (selector) => {
    const rules = declarationsOf(css, selector).join(' ')
    expect(rules).not.toMatch(/white-space:\s*nowrap/)
    expect(rules).not.toMatch(/flex:\s*none/)
  })

  it('keeps the qualifier unbroken', () => {
    expect(declarationsOf(css, `.${QUALIFIER_CLASS}`).join(' ')).toMatch(/white-space:\s*nowrap/)
  })
})

describe('the stylesheet of the confirmation sheet: the operation\'s column keeps the qualifier whole', () => {
  const css = read('../../../overlay/confirm-sheet/confirm-sheet.css')

  it('never shrinks the column below the unbroken qualifier it holds, so the main column gives way to it', () => {
    expect(declarationsOf(css, '.cs-head-side').join(' ')).not.toMatch(/min-width:\s*0/)
    expect(declarationsOf(css, '.cs-head-main').join(' ')).toMatch(/min-width:\s*0/)
  })
})
