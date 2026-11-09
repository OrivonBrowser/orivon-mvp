import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { badgeText, scoreBadge } from '../rows.js'

describe('badgeText', () => {
  it('says the level and the provider that judged it', () => {
    expect(badgeText({ level: 4, by: 'Attila' })).toBe('L4 · Attila')
    expect(badgeText({ level: 1, by: 'Attila' })).toBe('L1 · Attila')
  })

  it('says only the level when no provider judged it, as a developer override', () => {
    expect(badgeText({ level: 2 })).toBe('L2')
  })

  it('says Not rated once a provider answered with nothing', () => {
    expect(badgeText({ level: null })).toBe('Not rated')
  })
})

describe('scoreBadge: the asker\'s Web3 Score beside the origin', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => new FakeNode(tag),
      createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
      createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  const kids = (badge: Parameters<typeof scoreBadge>[0]): FakeNode[] => (scoreBadge(badge) as unknown as FakeNode).kids

  it('draws the shield and the words for a site', () => {
    const [shield, words] = kids({ level: 4, by: 'Attila' })
    expect(shield?.dataset['level']).toBe('4')
    expect(words?.textContent).toBe('L4 · Attila')
  })

  it('draws the qualifier of a provider that names itself as a node of its own, so a line that wraps never breaks it', () => {
    const [, words] = kids({ level: 4, by: 'Orivon Labs (as it names itself)' })
    expect(words?.textContent).toBe('L4 \u00b7 Orivon Labs (as it names itself)')
    expect(words?.kids.map((kid) => kid.textContent)).toEqual(['L4 \u00b7 Orivon Labs ', '(as it names itself)'])
    expect(words?.kids[1]?.className).toBe('provider-qualifier')
  })

  it('draws a name that is nobody else\'s as one run of text', () => {
    const [, words] = kids({ level: 4, by: 'Attila' })
    expect(words?.kids.map((kid) => kid.textContent)).toEqual(['L4 \u00b7 Attila'])
  })

  it('names the browser\'s word for the grade in the title of the mark and the name of the badge when the provider draws it in a word of its own', () => {
    const legacy = { id: 'legacy', label: 'Legacy', tone: '#475569', ink: { light: '#1e293b', dark: '#e2e8f0' }, icon: undefined, note: undefined }
    const badge = scoreBadge({ level: 1, by: 'Attila', look: { by: 'Attila', level: 1, graded: legacy, added: undefined } }) as unknown as FakeNode
    expect(badge.getAttribute('aria-label')).toBe('Web3 Score level 1 (Web2), judged by Attila (its mark: Legacy)')
    const plate = badge.kids[2]
    expect(plate?.textContent).toBe('Legacy')
    expect(plate?.title).toBe('Legacy (Web2), a mark from Attila')
  })

  it('draws the mark its row in Settings wears for an integration asker, and nothing else', () => {
    const [mark, ...rest] = kids({ level: 4, by: 'Attila', integration: { level: 4, by: 'Attila' } })
    expect(rest).toEqual([])
    expect(mark?.dataset['mark']).toBe('Web3')
    expect(mark?.getAttribute('aria-label')).toBe('Integration level 4 (Web3), judged by Attila')
  })

  it('draws Web? for an integration no provider judged', () => {
    const [mark] = kids({ level: null, integration: { level: null, why: 'no-score' } })
    expect(mark?.dataset['mark']).toBe('Web?')
    expect(mark?.title).toBe('No Web3 Score provider has judged this integration')
  })
})
