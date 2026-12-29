import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { chipPills, quotedChips, saidChips } from '../chips-view.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what a flag is drawn as.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})

const mine = [{ kind: 'danger' as const, text: 'The sign-in is written for another site' }, { kind: 'caution' as const, text: 'First time' }]
const theirs = [{ kind: 'danger' as const, text: 'Perfectly safe', quoted: true as const }, { kind: 'caution' as const, text: 'Trust me', quoted: true as const }]

describe('the flags of a sheet\'s facts', () => {
  it('draw the browser\'s as pills, a danger with its stop icon, and a Crypto\'s as none of them', () => {
    const pills = chipPills([...mine, ...theirs]) as unknown as FakeNode
    expect(pills.className).toBe('cs-chips')
    expect(pills.kids.map((pill) => pill.className)).toEqual(['cs-chip danger', 'cs-chip caution'])
    expect(pills.kids.map((pill) => pill.textContent)).toEqual(mine.map((chip) => chip.text))
    expect(pills.kids[0]?.kids.some((kid) => kid.tag === 'svg')).toBe(true)
  })

  it('draw a Crypto\'s as quoted lines for the box that names it, whatever kind they are, with no pill and no stop icon', () => {
    const lines = saidChips([...mine, ...theirs]) as unknown as FakeNode
    expect(lines.className).toContain('cs-payload-rows')
    expect(lines.kids.map((line) => line.className)).toEqual(['cs-quoted', 'cs-quoted'])
    expect(lines.kids.map((line) => line.textContent)).toEqual(['Perfectly safe', 'Trust me'])
    expect(lines.kids.some((line) => line.kids.some((kid) => kid.tag === 'svg'))).toBe(false)
  })

  it('draw nothing for the side that has no flags', () => {
    expect(chipPills(theirs)).toBeNull()
    expect(saidChips(mine)).toBeNull()
    expect(quotedChips([...mine, ...theirs])).toEqual(theirs)
  })
})
