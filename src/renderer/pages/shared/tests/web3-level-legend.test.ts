import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { LEGEND, LEVEL_MEANINGS, UNSCORED_LEAD, legendMark } from '../web3-level-legend.js'

beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('the legend of the Web3 Score marks', () => {
  it('tells the scale in order, each level keeping the one before, then Web? and Unprotected', () => {
    expect(LEVEL_MEANINGS.map((entry) => entry.level)).toEqual([1, 2, 3, 4])
    expect(LEGEND.map((entry) => entry.mark)).toEqual([1, 2, 3, 4, 'unscored', 'unprotected'])
    expect(LEGEND.map((entry) => entry.label)).toEqual(['Level 1', 'Level 2', 'Level 3', 'Level 4', null, null])
  })

  it('says what each mark means in the words of the Web3 Score card', () => {
    expect(LEGEND.map((entry) => entry.words)).toEqual([
      'A standard website. You get whatever its server sends you.',
      'Its files are checked against what its owner published, so nobody in between can change them.',
      'Also open source, and it reaches nothing outside without your consent.',
      'Also relies on no server at all: nobody can switch it off or show you false data.',
      'Orivon checks Levels 1 and 2 on this computer. Levels 3 and 4 come from the score provider you choose; until it has judged a site, the mark reads Web?.',
      'A Level 1 page that came over plain HTTP.'
    ])
    expect(LEGEND[4]?.words).toBe(`${UNSCORED_LEAD}Web?.`)
  })

  it('draws each as the mark every surface draws, named by its level, and the two qualifiers by what they are', () => {
    const drawn = LEGEND.map((entry) => legendMark(entry) as unknown as FakeNode)
    expect(drawn.map((chip) => chip.textContent)).toEqual(['Web2', 'Web2.5', 'Web2.5', 'Web3', 'Web?', 'Unprotected'])
    expect(drawn.map((chip) => chip.dataset['mark'])).toEqual(['Web2', 'Web2.5', 'Web2.5', 'Web3', 'Web?', 'Unprotected'])
    expect(drawn.every((chip) => chip.classes.has('web3-mark') && chip.classes.has('small') && chip.getAttribute('role') === 'img')).toBe(true)
    expect(drawn.map((chip) => chip.getAttribute('aria-label'))).toEqual([
      'Level 1 (Web2)',
      'Level 2 (Web2.5)',
      'Level 3 (Web2.5)',
      'Level 4 (Web3)',
      'No Web3 Score provider has judged it yet',
      'Unprotected: a Level 1 page that came over plain HTTP'
    ])
    expect(drawn.every((chip) => chip.title === chip.getAttribute('aria-label') && !chip.hidden)).toBe(true)
  })
})
