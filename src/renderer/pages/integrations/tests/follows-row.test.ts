// A row a package keeps in step with another row (`IntegrationRow.followsRow`) is drawn with no switch, in every list that draws a row and on the page of its integration, and says which row it
// follows; a row beside it that nothing keeps keeps its switch. The words of a refusal of a request to switch it are main's, put on the page as they come.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { followsWords, refusalWords } from '../model.js'
import type { IntegrationGroup, IntegrationRow, PageContext, Snapshot, TypeInfo } from '../types.js'
import { stateControl } from '../views/sections/state-control.js'
import { typeListView } from '../views/type-list.js'

const FOLLOWS = 'the first row of Somewhere'
const INFO: TypeInfo = { type: 'network-node', label: 'Nodes', blurb: 'Nodes.' }
const GROUP: IntegrationGroup = { type: 'network-node', key: 'ZETA_0_1', kind: 'ordered', keepsDefault: false, heading: 'ZETA_0_1', empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }

const row = (id: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow => ({
  id, key: 'ZETA_0_1', type: 'network-node', name: id.toUpperCase(), builtIn: false, site: 'package.example', state: 'off', order, isDefault: false, health: { status: 'off' }, privateWindows: false, ...extra
})
const KEPT = row('kept', 0, { followsRow: FOLLOWS })
const FREE = row('free', 1)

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

const contextOf = (rows: readonly IntegrationRow[], sent: Array<{ type: string, body: unknown }> = []): PageContext => {
  const snapshot: Snapshot = { rows: [...rows], groups: [GROUP], gaps: [] }
  return {
    snapshot, isPrivate: false, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, navigate: () => {},
    request: async (type: string, body: unknown) => { sent.push({ type, body }); return { ok: true } }
  } as unknown as PageContext
}

/** Every descendant of `node` drawn as `tag`: the fake document's selectors know classes only. */
const byTag = (node: FakeNode, tag: string): FakeNode[] => node.kids.flatMap((kid) => [...(kid.tag === tag ? [kid] : []), ...byTag(kid, tag)])

/** The group's rows as the generic list draws them, by the id each was given. */
function drawn (rows: readonly IntegrationRow[]): Map<string, FakeNode> {
  const root = new FakeNode('div')
  typeListView.render(root as unknown as HTMLElement, INFO, contextOf(rows), { view: 'type', type: INFO.type })
  const items = root.querySelectorAll('.irow')
  return new Map(rows.map((each, at) => [each.id, items[at] as FakeNode]))
}

describe('a row a package keeps in step with another row, in a list', () => {
  it('says which row it follows under its name and has no switch, no Default and no Make default', () => {
    const item = drawn([KEPT, FREE]).get('kept')!
    expect(item.querySelector('.row-follows')?.textContent).toBe('Follows the first row of Somewhere')
    expect(item.querySelector('.row-follows')?.textContent).toBe(followsWords(FOLLOWS))
    expect(item.querySelectorAll('.switch')).toHaveLength(0)
    expect(byTag(item, 'input')).toHaveLength(0)
    expect(item.querySelectorAll('.default-badge')).toHaveLength(0)
    expect(item.querySelector('.row-control')?.kids).toEqual([])
  })

  it('leaves the row beside it its switch and says nothing of a row it follows', () => {
    const item = drawn([KEPT, FREE]).get('free')!
    expect(item.querySelectorAll('.switch')).toHaveLength(1)
    expect(byTag(item, 'input')).toHaveLength(1)
    expect(item.querySelectorAll('.row-follows')).toHaveLength(0)
  })
})

describe('the page of an integration whose rows a package keeps in step with another row', () => {
  it('draws no switch and says which row decides, when every row of it is kept', () => {
    const control = stateControl([KEPT], contextOf([KEPT]))
    expect(control?.textContent).toBe(`Follows ${FOLLOWS}`)
    expect(byTag(control as unknown as FakeNode, 'input')).toHaveLength(0)
  })

  it('draws the switch for the rows nothing keeps, and asks the registry only about those', () => {
    const sent: Array<{ type: string, body: unknown }> = []
    const control = stateControl([KEPT, FREE], contextOf([KEPT, FREE], sent)) as unknown as FakeNode
    const inputs = byTag(control, 'input') as unknown as Array<{ checked: boolean, onchange: () => void }>
    expect(inputs).toHaveLength(1)
    const [input] = inputs as [{ checked: boolean, onchange: () => void }]
    input.checked = true
    input.onchange()
    expect(sent).toEqual([{ type: 'setState', body: { id: 'free', key: 'ZETA_0_1', state: 'on' } }])
  })

  it('has no control at all for an integration with no row', () => {
    expect(stateControl([], contextOf([]))).toBeNull()
  })
})

describe('the words of the refusal of a request to switch a kept row', () => {
  it('are main\'s, which name the row to switch, and a plain sentence when main gave none', () => {
    expect(refusalWords('in-step', 'It follows the first row of Somewhere, so it cannot be switched here: switch that row instead.')).toContain('the first row of Somewhere')
    expect(refusalWords('in-step')).toBe('A package keeps this row in step with another row, so it cannot be switched here.')
  })
})
