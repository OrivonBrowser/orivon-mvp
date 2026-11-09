import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationMark } from '../../../../trust/integration-mark.js'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { Place } from '../router.js'
import type { IntegrationRow, PageContext, Snapshot } from '../types.js'
import { healthView } from '../views/health.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the Health view drew.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const PLACE: Place = { view: 'health' }

const failing = (id: string, name: string, mark?: IntegrationMark): IntegrationRow => ({
  id,
  key: 'k',
  type: 'network-node',
  name,
  builtIn: false,
  site: 'site.example',
  state: 'on',
  order: 0,
  isDefault: false,
  health: { status: 'failing', reason: 'it does not answer' },
  privateWindows: true,
  ...(mark === undefined ? {} : { mark })
})

/** Draws the Health view over `rows`, and gives back the card of each row by its id. */
function drawn (...rows: IntegrationRow[]): (id: string) => FakeNode | undefined {
  const snapshot = { rows, groups: [], gaps: [] } as Snapshot
  const ctx = { snapshot, isPrivate: false, canFindOne: false, canReportProblem: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {} } as unknown as PageContext
  const root = new FakeNode('div')
  healthView.render(root as unknown as HTMLElement, PLACE, ctx)
  return (id) => root.querySelectorAll('.health-card').find((card) => card.dataset['id'] === id)
}

const titleOf = (card: FakeNode | undefined): FakeNode | undefined => card?.querySelector('.card-title') ?? undefined
const markedClasses = (title: FakeNode | undefined): string[] => (title?.kids ?? []).map((kid) => kid.className)

describe('the card of an integration that is not working', () => {
  it('wears the mark the providers gave the integration, after its name and before its type, as every other list draws it', () => {
    const card = drawn(failing('site.example#feed', 'Price feed', { level: 4, by: 'Attila' }))('site.example#feed')
    const title = titleOf(card)
    expect(markedClasses(title)).toEqual(['card-name', 'row-marks', 'muted card-type'])
    const chip = title?.querySelector('.web3-mark')
    expect(chip?.textContent).toBe('Web3')
    expect(chip?.getAttribute('aria-label')).toBe('Integration level 4 (Web3), judged by Attila')
  })

  it('wears Web? with the red "!" when a provider warns while the first has yet to answer', () => {
    const card = drawn(failing('site.example#feed', 'Price feed', { level: null, why: 'asking', warning: 'Warning: malware (Kann)' }))('site.example#feed')
    const chip = titleOf(card)?.querySelector('.web3-mark')
    expect(chip?.textContent).toBe('Web?')
    expect(chip?.dataset['warned']).toBe('true')
    expect(chip?.getAttribute('aria-label')).toContain('Warning: malware (Kann)')
  })

  it('draws no mark for a row the providers do not judge, and still reads whole', () => {
    const card = drawn(failing('site.example#feed', 'Price feed'))('site.example#feed')
    expect(markedClasses(titleOf(card))).toEqual(['card-name', 'muted card-type'])
    expect(card?.textContent).toContain('Failing: it does not answer')
  })
})
