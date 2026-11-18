import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { rowSignature } from '../model.js'
import type { IntegrationGroup, IntegrationRow, PageContext, Snapshot, TypeInfo, TypeView } from '../types.js'
import { typeList, typeListView } from '../views/type-list.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see which row elements a draw kept.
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

const INFO: TypeInfo = { type: 'network-node', label: 'Nodes', blurb: 'Nodes.' }
const asked = 'the providers are still being asked'

function row (id: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'BTC_0_1', type: 'network-node', name: id.toUpperCase(), builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

const GROUP: IntegrationGroup = { type: 'network-node', key: 'BTC_0_1', kind: 'ordered', keepsDefault: false, heading: 'BTC_0_1', empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }

function snapshot (...rows: IntegrationRow[]): Snapshot {
  return { rows, groups: [GROUP], gaps: [] }
}

const THREE = (): IntegrationRow[] => [row('a', 0), row('b', 1), row('c', 2)]

/** Draws the list over `shown` as one draw, and gives back its row elements in the order drawn. */
function draw (root: FakeNode, shown: Snapshot, keepRows: boolean, view: TypeView = typeListView, info: TypeInfo = INFO): FakeNode[] {
  const ctx = { snapshot: shown, isPrivate: false, canFindOne: false, keepRows, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, request: async () => ({ ok: true }), navigate: () => {} } as unknown as PageContext
  view.render(root as unknown as HTMLElement, info, ctx, { view: 'type', type: info.type })
  return root.querySelectorAll('.irow')
}

const within = (root: FakeNode, element: FakeNode): boolean => element === root || (element.parent !== null && within(root, element.parent))

const markWords = (element: FakeNode | undefined): string[] => (element?.querySelectorAll('.web3-mark') ?? []).map((chip) => chip.getAttribute('aria-label') ?? '')

describe('the rows of the list across a draw for a change main announced', () => {
  it('keeps every row element when nothing the rows show changed, though the registry answered with new objects', () => {
    const root = new FakeNode('div')
    const first = draw(root, snapshot(...THREE()), false)
    const second = draw(root, snapshot(...THREE()), true)
    expect(first).toHaveLength(3)
    expect(second.every((element, at) => element === first[at])).toBe(true)
    expect(second.every((element) => within(root, element))).toBe(true)
  })

  it('keeps the element of a row whose mark changed and draws the new mark on it, on the line of its name, whether or not it wore one', () => {
    const root = new FakeNode('div')
    const asking = { level: null, why: 'asking' as const }
    const first = draw(root, snapshot(row('a', 0, { mark: asking }), row('b', 1), row('c', 2)), false)
    expect(markWords(first[0])[0]).toContain(asked)
    expect(markWords(first[1])).toEqual([])

    const second = draw(root, snapshot(row('a', 0, { mark: { level: null, why: 'no-provider' } }), row('b', 1, { mark: { level: 4, by: 'Attila' } }), row('c', 2)), true)
    expect(second.every((element, at) => element === first[at])).toBe(true)
    expect(markWords(second[0])[0]).not.toContain(asked)
    expect(markWords(second[0])).toHaveLength(1)
    expect(markWords(second[1])[0]).toContain('Attila')
    // The mark stands on the line of the name, after the link to the row's page.
    const nameLine = (second[1] as FakeNode).querySelector('.row-nameline')?.kids.map((kid) => kid.className)
    expect(nameLine).toEqual(['row-name', 'row-marks'])

    const third = draw(root, snapshot(row('a', 0), row('b', 1, { mark: { level: 4, by: 'Attila' } }), row('c', 2)), true)
    expect(third.every((element, at) => element === first[at])).toBe(true)
    expect(markWords(third[0])).toEqual([])
    expect(third[0]?.querySelectorAll('.row-marks')).toHaveLength(0)
  })

  it('makes again only the row whose words changed, and the rows its place among them changed', () => {
    const root = new FakeNode('div')
    const first = draw(root, snapshot(...THREE()), false)
    const failing = row('b', 1, { health: { status: 'failing', reason: 'it does not answer' } })
    const second = draw(root, snapshot(row('a', 0), failing, row('c', 2)), true)
    expect([0, 1, 2].map((at) => second[at] === first[at])).toEqual([true, false, true])

    const swapped = draw(root, snapshot(row('b', 0), row('a', 1), row('c', 2)), true)
    expect(swapped.map((element) => first.includes(element))).toEqual([false, false, true])
    expect(swapped[2]).toBe(first[2])
  })

  it('makes every row again for a draw that is not for a change main announced, and after the view was left', () => {
    const root = new FakeNode('div')
    const first = draw(root, snapshot(...THREE()), false)
    const own = draw(root, snapshot(...THREE()), false)
    expect(own.some((element) => first.includes(element))).toBe(false)

    typeListView.leave?.()
    const after = draw(root, snapshot(...THREE()), true)
    expect(after.some((element) => own.includes(element))).toBe(false)
  })

  it('makes a row again when its Remove is waiting for the second press, or the window is private', () => {
    const rows = (): IntegrationRow[] => [row('a', 0, { builtIn: false, site: 'site.example' }), row('b', 1)]
    const base = rowSignature(rows()[0] as IntegrationRow, GROUP, rows(), false, false, false)
    expect(rowSignature(rows()[0] as IntegrationRow, GROUP, rows(), false, false, true)).not.toBe(base)
    expect(rowSignature(rows()[0] as IntegrationRow, GROUP, rows(), false, true, false)).not.toBe(base)
    expect(rowSignature(rows()[0] as IntegrationRow, GROUP, rows(), true, false, false)).not.toBe(base)
    expect(rowSignature(rows()[0] as IntegrationRow, { ...GROUP, kind: 'exclusive' }, rows(), false, false, false)).not.toBe(base)
    expect(rowSignature(rows()[0] as IntegrationRow, GROUP, rows(), false, false, false)).toBe(base)
  })

  it('makes every row again when the type words or controls the row itself, for those read more than the row', () => {
    for (const parts of [{ words: () => 'w' }, { control: () => [] }] as const) {
      const view = typeList(parts as never)
      const root = new FakeNode('div')
      const first = draw(root, snapshot(...THREE()), false, view)
      const second = draw(root, snapshot(...THREE()), true, view)
      expect(first).toHaveLength(3)
      expect(second.some((element) => first.includes(element))).toBe(false)
      view.leave?.()
    }
  })
})

describe('the marks of the list when only a verdict landed', () => {
  const asking = { level: null, why: 'asking' as const }
  const mark = { level: 4 as const, by: 'Attila' }

  it('draws each new mark on the row element that stands, for a row of the generic list and for one a type controls itself', () => {
    for (const view of [typeListView, typeList({ control: () => [] })]) {
      const root = new FakeNode('div')
      const first = draw(root, snapshot(row('a', 0, { mark: asking }), row('b', 1), row('c', 2)), false, view)
      expect(view.remark?.(snapshot(row('a', 0, { mark }), row('b', 1, { mark }), row('c', 2)), INFO)).toBe(true)
      expect(root.querySelectorAll('.irow').every((element, at) => element === first[at])).toBe(true)
      expect(markWords(first[0])[0]).toContain('Attila')
      expect(markWords(first[1])[0]).toContain('Attila')
      expect(markWords(first[2])).toEqual([])
      view.leave?.()
    }
  })

  it('says it cannot when a row the registry lists has no element in the last draw, and after the view was left', () => {
    const root = new FakeNode('div')
    draw(root, snapshot(row('a', 0), row('b', 1)), false)
    expect(typeListView.remark?.(snapshot(row('a', 0), row('b', 1), row('c', 2)), INFO)).toBe(false)
    typeListView.leave?.()
    expect(typeListView.remark?.(snapshot(row('a', 0), row('b', 1)), INFO)).toBe(false)
  })
})

describe('the engine row of a group of name resolvers', () => {
  const NAMES: IntegrationGroup = { ...GROUP, type: 'name-resolution', key: '*', heading: 'Every other name', engineFirst: true }
  const resolver = (id: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow => row(id, order, { type: 'name-resolution', key: '*', builtIn: false, site: 'site.example', ...extra })
  const chromium = (order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow => row('builtin:chromium', order, { type: 'name-resolution', key: '*', name: 'Orivon', engine: true, ...extra })
  const NAMES_INFO: TypeInfo = { type: 'name-resolution', label: 'Name resolvers', blurb: 'Names.' }
  const drawNames = (rows: IntegrationRow[]): FakeNode[] => draw(new FakeNode('div'), { rows, groups: [NAMES], gaps: [] }, false, typeListView, NAMES_INFO)

  it('is drawn as plain text with the tag Built in engine, has a grip like any row, and offers no Details', () => {
    const [first, second] = drawNames([resolver('a', 0), chromium(1)])
    expect(second?.querySelector('.row-name')?.tag).toBe('span')
    expect(second?.querySelector('.row-name')?.textContent).toBe('Orivon')
    expect(second?.querySelector('.engine-tag')?.textContent).toBe('Built in engine')
    expect(second?.querySelectorAll('.drag-grip')).toHaveLength(1)
    expect(first?.querySelector('.row-name')?.tag).toBe('a')
    expect(first?.querySelectorAll('.engine-tag')).toHaveLength(0)
    expect(first?.querySelectorAll('.pin-mark')).toHaveLength(0)
  })

  it('has its switch disabled in Every other name while no row above it is on, and enabled once one is', () => {
    const locked = (rows: IntegrationRow[]): boolean => (drawNames(rows).find((element) => element.querySelector('.row-name')?.textContent === 'Orivon')?.querySelector('.switch')?.kids[0] as { disabled?: boolean } | undefined)?.disabled === true
    expect(locked([chromium(0)])).toBe(true)
    expect(locked([resolver('a', 0, { state: 'off' }), chromium(1)])).toBe(true)
    expect(locked([resolver('a', 0), chromium(1)])).toBe(false)
    expect(locked([resolver('a', 0), chromium(1, { state: 'off' })])).toBe(false)
  })
})

describe('a copy that serves the group and is switched off', () => {
  const SERVED: IntegrationGroup = { ...GROUP, key: 'READ_0_1', heading: 'READ_0_1', servedBy: [{ id: 'h', key: 'BTC_0_1' }] }
  const home = (state: IntegrationRow['state']): IntegrationRow => row('h', 0, state === 'off' ? { state, health: { status: 'off' } } : {})
  const served = (root: FakeNode): FakeNode[] => root.querySelectorAll('.served-row')
  const switchOf = (element: FakeNode | undefined): FakeNode | undefined => element?.querySelector('.switch')?.kids[0]

  it('is drawn in the group as an off row with its switch off, and the group does not read empty', () => {
    const root = new FakeNode('div')
    draw(root, { rows: [home('off')], groups: [GROUP, SERVED], gaps: [] }, false)
    const [copy] = served(root)
    expect(served(root)).toHaveLength(1)
    expect(copy?.classes.has('off')).toBe(true)
    expect(copy?.querySelector('.row-health')?.textContent).toBe('Off')
    expect(switchOf(copy)?.getAttribute('aria-label')).toBe('H is off')
    expect(switchOf(copy)).toMatchObject({ checked: false })
    expect(copy?.querySelectorAll('.drag-grip')).toHaveLength(0)
    expect(root.querySelectorAll('.empty-key')).toHaveLength(0)
  })

  it('names the switch of the copy apart from the switch of the row under its own key, so the keyboard comes back to the copy', () => {
    const root = new FakeNode('div')
    draw(root, { rows: [home('off')], groups: [GROUP, SERVED], gaps: [] }, false)
    const keys = root.querySelectorAll('.irow').map((each) => switchOf(each)?.dataset['focus'])
    expect(keys).toEqual(['h\nBTC_0_1:switch', 'h\nBTC_0_1\n@READ_0_1:switch'])
  })

  it('is drawn as an on row when its switch is turned back on', () => {
    const root = new FakeNode('div')
    draw(root, { rows: [home('off')], groups: [GROUP, SERVED], gaps: [] }, false)
    draw(root, { rows: [home('on')], groups: [GROUP, SERVED], gaps: [] }, true)
    const [copy] = served(root)
    expect(served(root)).toHaveLength(1)
    expect(copy?.classes.has('off')).toBe(false)
    expect(switchOf(copy)).toMatchObject({ checked: true })
  })
})

describe('the note under the heading of a link scheme', () => {
  const links: IntegrationGroup = { ...GROUP, type: 'link-scheme', key: 'fixproto', kind: 'exclusive', heading: 'fixproto: links' }
  const linkInfo: TypeInfo = { type: 'link-scheme', label: 'Link schemes', blurb: 'Links.' }
  const drawLinks = (root: FakeNode, group: IntegrationGroup): void => {
    const shown: Snapshot = { rows: [row('app', 0, { key: 'fixproto', type: 'link-scheme', builtIn: false })], groups: [group], gaps: [] }
    const ctx = { snapshot: shown, isPrivate: false, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, request: async () => ({ ok: true }), navigate: () => {} } as unknown as PageContext
    typeListView.render(root as unknown as HTMLElement, linkInfo, ctx, { view: 'type', type: 'link-scheme' })
  }

  it('is said once, between the heading and the rows, for a scheme a protocol serves', () => {
    const root = new FakeNode('div')
    drawLinks(root, { ...links, note: 'Opens in the browser through Protocols' })
    expect(root.querySelectorAll('.group-note').map((each) => each.textContent)).toEqual(['Opens in the browser through Protocols'])
    const order = root.querySelector('.group')?.kids.map((kid) => kid.classes.has('group-head') ? 'head' : kid.classes.has('group-note') ? 'note' : kid.classes.has('path-strip') ? 'path' : kid.classes.has('rows') ? 'rows' : 'other')
    expect(order).toEqual(['head', 'note', 'path', 'rows'])
  })

  it('is absent for every other group', () => {
    const root = new FakeNode('div')
    drawLinks(root, links)
    expect(root.querySelectorAll('.group-note')).toHaveLength(0)
  })
})
