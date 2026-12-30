import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { TOGETHER_FROM, resolversOff, namesPageOf } from '../names-model.js'
import { pathFor, placeFor } from '../router.js'
import type { IntegrationGroup, IntegrationRow, PageContext, Snapshot, TypeInfo } from '../types.js'
import { namesView } from '../views/names.js'

// There is no DOM under vitest: a document that builds elements and text is enough to read the page back.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
  namesView.leave?.()
  vi.unstubAllGlobals()
})

const INFO: TypeInfo = { type: 'name-resolution', label: 'Name resolution', blurb: 'Names.' }
const group = (key: string): IntegrationGroup => ({ type: 'name-resolution', key, kind: 'ordered', keepsDefault: false, heading: key === '*' ? 'Every other name' : `Names ending ${key}`, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' })
const row = (id: string, key: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow =>
  ({ id, key, type: 'name-resolution', name: id, builtIn: false, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra })
const engine = (key: string, order: number): IntegrationRow => row(`engine${key}`, key, order, { engine: true, builtIn: true })

const MANY = Array.from({ length: TOGETHER_FROM }, (_, i) => `.many${String(i)}`)
/** One ending of its own, one where another resolver stands first, and as many of the registrar's as are listed together. */
const SNAPSHOT: Snapshot = {
  rows: [
    row('ens', '.eth', 0), engine('.eth', 1),
    row('first', '.both', 0), row('registrar', '.both', 1), engine('.both', 2),
    ...MANY.flatMap((key) => [row('registrar', key, 0), engine(key, 1)]),
    engine('*', 0)
  ],
  groups: ['.eth', '.both', ...MANY, '*'].map(group),
  gaps: []
}

function draw (snapshot: Snapshot, ending?: string): { readonly root: FakeNode, readonly navigated: Array<[string, boolean | undefined]> } {
  const navigated: Array<[string, boolean | undefined]> = []
  const ctx = { snapshot, isPrivate: false, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, request: async () => ({ ok: true }), navigate: (path: string, stay?: boolean) => { navigated.push([path, stay]) } } as unknown as PageContext
  const root = new FakeNode('div')
  namesView.render(root as unknown as HTMLElement, INFO, ctx, { view: 'type', type: 'name-resolution', ...(ending === undefined ? {} : { ending }) })
  return { root, navigated }
}

const all = (root: FakeNode, name: string): FakeNode[] => [...root.classes.has(name) ? [root] : [], ...root.kids.flatMap((kid) => all(kid, name))]

describe('the endings of Name resolution', () => {
  it('are listed together under a resolver that comes first for many, and drawn whole otherwise', () => {
    const page = namesPageOf(SNAPSHOT, SNAPSHOT.groups)
    expect(page.apart.map((each) => each.key)).toEqual(['.eth', '.both'])
    expect(page.sets.map((set) => [set.id, set.groups.map((each) => each.key)])).toEqual([['registrar', MANY]])
    expect(page.other?.key).toBe('*')
  })

  it('are each drawn whole below that number', () => {
    const groups = SNAPSHOT.groups.filter((each) => each.key !== MANY[0])
    expect(namesPageOf(SNAPSHOT, groups).sets).toEqual([])
    expect(namesPageOf(SNAPSHOT, groups).apart).toHaveLength(groups.length - 1)
  })

  it('stay where they are when the person turns one off', () => {
    const off: Snapshot = { ...SNAPSHOT, rows: SNAPSHOT.rows.map((each) => each.key === MANY[1] && each.id === 'registrar' ? { ...each, state: 'off' } : each) }
    expect(namesPageOf(off, off.groups).sets[0]?.groups.map((each) => each.key)).toEqual(MANY)
    expect(MANY.filter((key) => resolversOff(off, group(key)))).toEqual([MANY[1]])
  })
})

describe('the page', () => {
  it('draws the chosen ending alone of a set, the first when the address names none or one it does not hold', () => {
    for (const [ending, shown] of [[undefined, MANY[0]], [MANY[3], MANY[3]], ['.gone', MANY[0]]] as const) {
      const { root } = draw(SNAPSHOT, ending)
      expect(all(root, 'group-head').map((each) => each.textContent)).toEqual(['Names ending .eth', 'Names ending .both', `Names ending ${String(shown)}`, 'Every other name'])
      expect(all(root, 'set-head').map((each) => each.textContent)).toEqual([`${String(TOGETHER_FROM)} endings of registrar`])
    }
  })

  it('links each ending, marks the chosen one, and moves to another in place', () => {
    const { root, navigated } = draw(SNAPSHOT, MANY[2])
    const links = all(root, 'ending')
    expect(links.map((link) => link.textContent)).toEqual(MANY)
    expect(links.filter((link) => link.getAttribute('aria-current') === 'true').map((link) => link.textContent)).toEqual([MANY[2]])
    ;(links[4] as unknown as { onclick: (event: unknown) => void }).onclick({ preventDefault: () => {} })
    expect(navigated).toEqual([[pathFor({ view: 'type', type: 'name-resolution', ending: MANY[4] as string }), true]])
  })
})

describe('the address of an ending', () => {
  it('is read back as it is written, and one that is no ending is the page itself', () => {
    const place = { view: 'type', type: 'name-resolution', ending: '.crypto' } as const
    const [pathname, search] = pathFor(place).split('?')
    expect(placeFor(pathname as string, `?${search as string}`)).toEqual({ place, canonical: null })
    for (const bad of ['crypto', '.a.b', '.Ünder', '']) expect(placeFor(pathname as string, `?ending=${encodeURIComponent(bad)}`).place).toEqual({ view: 'type', type: 'name-resolution' })
  })
})
