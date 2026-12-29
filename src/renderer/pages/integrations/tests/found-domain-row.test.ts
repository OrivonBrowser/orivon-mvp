import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { FORGET_FOUND_WORDS, foundLabel, foundWords, forgetFoundWords } from '../model.js'
import type { FoundCarrier, IntegrationGroup, IntegrationRow, PageContext, Snapshot, TypeInfo } from '../types.js'
import { typeListView } from '../views/type-list.js'

const PROXY: FoundCarrier = { kind: 'proxy' }
const TUNNEL: FoundCarrier = { kind: 'integration', name: 'Carrier' }

describe('the words of a found domain', () => {
  it('say who looks the names up, and that nobody declared the domain', () => {
    expect(foundWords(PROXY, 'on')).toBe('Through your proxy, found automatically')
    expect(foundWords(TUNNEL, 'on')).toBe('Through Carrier, found automatically')
    expect(foundWords({ kind: 'integration' }, 'on')).toBe('Through a tunnel integration, found automatically')
  })

  it('say that the names open nowhere while the domain is off, and still who it was found for', () => {
    expect(foundWords(PROXY, 'off')).toBe('Off, so these names open nowhere. Found automatically through your proxy')
    expect(foundWords(TUNNEL, 'off')).toBe('Off, so these names open nowhere. Found automatically through Carrier')
  })

  it('name the domain on the switch and on Forget, and say when it is found again', () => {
    expect(foundLabel({ name: 'Orivon', key: '.tunnelled' })).toBe('Orivon for names ending .tunnelled')
    expect(FORGET_FOUND_WORDS).toBe('Forget')
    expect(forgetFoundWords({ key: '.tunnelled' }, PROXY)).toBe('Forget .tunnelled: it is found again the next time a name under it opens through your proxy')
  })
})

beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
    addEventListener: () => {},
    removeEventListener: () => {}
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
  typeListView.leave?.()
  vi.unstubAllGlobals()
})

const INFO: TypeInfo = { type: 'name-resolution', label: 'Name resolution', blurb: 'Names.' }
const GROUP: IntegrationGroup = { type: 'name-resolution', key: '.tunnelled', kind: 'additive', keepsDefault: false, heading: 'Names ending .tunnelled', empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }

const found = (state: IntegrationRow['state'], carrier: FoundCarrier = PROXY): IntegrationRow => ({
  id: 'found:.tunnelled', key: '.tunnelled', type: 'name-resolution', name: 'Orivon', builtIn: true, engine: true, state, order: 0, isDefault: false,
  health: { status: state === 'on' ? 'working' : 'off' }, privateWindows: true, found: { carrier }
})

/** Draws the one group and gives back its row, with the requests the page sends. */
function draw (row: IntegrationRow, isPrivate = false): { item: FakeNode, sent: Array<{ type: string, body: unknown }> } {
  const sent: Array<{ type: string, body: unknown }> = []
  const snapshot: Snapshot = { rows: [row], groups: [GROUP], gaps: [] }
  const ctx = {
    snapshot, isPrivate, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, navigate: () => {},
    request: async (type: string, body: unknown) => { sent.push({ type, body }); return { ok: true } }
  } as unknown as PageContext
  const root = new FakeNode('div')
  typeListView.render(root as unknown as HTMLElement, INFO, ctx, { view: 'type', type: INFO.type })
  const item = root.querySelectorAll('.irow')[0]
  if (item === undefined) throw new Error('no row drawn')
  return { item, sent }
}

const buttons = (item: FakeNode): FakeNode[] => item.kids.filter((kid) => kid.tag === 'button')

describe('the row of a found domain', () => {
  it('says who looks its names up under the name, tagged Built in engine, with no link to a page and no grip', () => {
    const { item } = draw(found('on'))
    expect(item.querySelector('.row-found')?.textContent).toBe('Through your proxy, found automatically')
    expect(item.querySelector('.row-origin')?.textContent).toBe('Built in engine')
    expect(item.querySelectorAll('a')).toHaveLength(0)
    expect(item.querySelector('.row-name')?.tag).toBe('span')
    expect(item.querySelectorAll('.drag-grip')).toHaveLength(0)
    expect(item.querySelectorAll('.row-pos')).toHaveLength(0)
    // The column stays, empty, so the tile lines up with the rows of the groups above and below.
    expect(item.querySelector('.row-lead')?.kids).toEqual([])
  })

  it('says the names open nowhere once the domain is off', () => {
    expect(draw(found('off', TUNNEL)).item.querySelector('.row-found')?.textContent).toBe('Off, so these names open nowhere. Found automatically through Carrier')
  })

  it('switches the record, not a row of the registry, and says which domain the switch is for', () => {
    const { item, sent } = draw(found('on'))
    const input = item.querySelector('.switch')?.kids[0] as unknown as { checked: boolean, onchange: () => void } & FakeNode
    expect(input.getAttribute('aria-label')).toBe('Orivon for names ending .tunnelled is on')
    input.checked = false
    input.onchange()
    expect(sent).toEqual([{ type: 'setFoundState', body: { domain: '.tunnelled', state: 'off' } }])
  })

  it('offers Forget in the place of the menu, which asks for the domain to be forgotten with no second press, and no menu, Details or Remove', () => {
    const { item, sent } = draw(found('on'))
    expect(item.querySelectorAll('.btn')).toHaveLength(1)
    const [forget] = buttons(item)
    expect(forget?.textContent).toBe('Forget')
    expect(forget?.title).toBe('Forget .tunnelled: it is found again the next time a name under it opens through your proxy')
    ;(forget as unknown as { onclick: () => void }).onclick()
    expect(sent).toEqual([{ type: 'forgetFound', body: { domain: '.tunnelled' } }])
  })

  it('offers no Forget in a private window, which removes nothing', () => {
    const { item } = draw(found('on'), true)
    expect(buttons(item)).toHaveLength(0)
    expect(item.querySelector('.switch')).not.toBeNull()
  })
})
