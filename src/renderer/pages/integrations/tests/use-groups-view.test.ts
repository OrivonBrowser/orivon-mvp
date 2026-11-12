import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { DetailUse, DetailUseGroup, PageContext } from '../types.js'
import { useGroups } from '../views/sections/use-groups.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the groups of a code draw.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const ID = 'https://assistant.example#assistant'
const group = (id: string, extra: Partial<DetailUseGroup> = {}): DetailUseGroup =>
  ({ id, words: `Words of ${id}`, risk: 'low', required: false, on: false, switchable: true, ...extra })
const use = (groups: readonly DetailUseGroup[] | undefined): DetailUse =>
  ({ code: 'TOKENS_0_1@tokens.eth', words: 'Tokens (spend)', optional: true, options: [], changeable: false, ...(groups === undefined ? {} : { groups }) })

interface Sent { readonly type: string, readonly body: object }
const contextOf = (sent: Sent[] = []): PageContext => ({
  announce: () => {},
  say: () => {},
  refresh: () => {},
  request: async (type: string, body?: object) => { sent.push({ type, body: body ?? {} }); return { ok: true } }
}) as unknown as PageContext

const draw = (groups: readonly DetailUseGroup[] | undefined, canSwitch = true, sent: Sent[] = []): FakeNode | null =>
  useGroups(ID, use(groups), contextOf(sent), canSwitch) as unknown as FakeNode | null
const lines = (list: FakeNode): FakeNode[] => list.querySelectorAll('.entry-group')
const inputOf = (line: FakeNode): FakeNode | undefined => line.querySelector('.switch')?.kids[0]

describe('the groups of a code in an integration\'s entry', () => {
  it('draws nothing for a code the entry lists no group of', () => {
    expect(draw(undefined)).toBeNull()
    expect(draw([])).toBeNull()
  })

  it('says the module\'s words for each group, in the order main sent, with its risk beside them', () => {
    const list = draw([group('spend', { risk: 'low' }), group('publish', { risk: 'high' })]) as FakeNode
    expect(lines(list).map((line) => line.querySelector('.entry-group-words')?.kids[0]?.textContent)).toEqual(['Words of spend', 'Words of publish'])
    expect(lines(list).map((line) => line.querySelector('.risk-chip')?.dataset['risk'])).toEqual(['low', 'high'])
    expect(lines(list).map((line) => line.querySelector('.risk-chip')?.textContent)).toEqual(['Low', 'High'])
  })

  it('marks a severe group with a stop icon as well as its colour, and no other level', () => {
    const list = draw([group('a', { risk: 'severe' }), group('b', { risk: 'high' })]) as FakeNode
    const [severe, high] = lines(list).map((line) => line.querySelector('.risk-chip') as FakeNode)
    expect(severe?.kids.length).toBeGreaterThan(1)
    expect(high?.kids.length).toBe(1)
  })

  it('draws a group the person may switch as a switch that says whether it is on', () => {
    const list = draw([group('spend', { on: true }), group('publish', { on: false })]) as FakeNode
    const [spend, publish] = lines(list).map((line) => inputOf(line))
    expect(spend).toMatchObject({ type: 'checkbox', checked: true })
    expect(spend?.getAttribute('aria-label')).toBe('Words of spend is on')
    expect(publish).toMatchObject({ type: 'checkbox', checked: false })
    expect(publish?.getAttribute('aria-label')).toBe('Words of publish is off')
  })

  it('asks main for that group alone, with the state the person put the switch in', () => {
    const sent: Sent[] = []
    const list = draw([group('spend', { on: true }), group('publish')], true, sent) as FakeNode
    const input = inputOf(lines(list)[1] as FakeNode) as FakeNode & { checked: boolean, onchange: () => void }
    input.checked = true
    input.onchange()
    expect(sent).toEqual([{ type: 'setUseGroup', body: { id: ID, code: 'TOKENS_0_1@tokens.eth', group: 'publish', on: true } }])
  })

  it('labels a group the integration cannot do without Required, with no switch', () => {
    const list = draw([group('read', { required: true, on: true, switchable: false })]) as FakeNode
    const line = lines(list)[0] as FakeNode
    expect(line.querySelector('.switch')).toBeNull()
    expect(line.querySelector('.badge')?.textContent).toBe('Required')
  })

  it('does not draw a switch for a group an integration of its kind could not be given: it is Off, and says why to a screen reader', () => {
    const list = draw([group('sign', { switchable: false })]) as FakeNode
    const line = lines(list)[0] as FakeNode
    expect(line.querySelector('.switch')).toBeNull()
    const badge = line.querySelector('.badge') as FakeNode
    expect(badge.textContent).toBe('Off')
    expect(badge.getAttribute('aria-label')).toBe('Words of sign is off and cannot be turned on for this kind of integration')
  })

  it('draws a switch that is on even where the group could not be turned on again, so the person can take it away', () => {
    const list = draw([group('sign', { on: true, switchable: true })]) as FakeNode
    expect(inputOf(lines(list)[0] as FakeNode)).toMatchObject({ checked: true })
  })

  it('draws no switch at all for an integration Orivon turned off, only what each group is now', () => {
    const list = draw([group('spend', { on: true }), group('publish')], false) as FakeNode
    expect(list.querySelectorAll('.switch')).toEqual([])
    expect(lines(list).map((line) => line.querySelector('.badge')?.textContent)).toEqual(['On', 'Off'])
  })

  it('gives each switch its own focus key, so a redraw puts the focus back on the one the person used', () => {
    const list = draw([group('spend'), group('publish')]) as FakeNode
    const keys = lines(list).map((line) => inputOf(line)?.dataset['focus'])
    expect(keys).toEqual([`${ID}\nTOKENS_0_1@tokens.eth:group:spend`, `${ID}\nTOKENS_0_1@tokens.eth:group:publish`])
  })
})
