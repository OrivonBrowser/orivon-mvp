import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { FakeNode } from '../../../tests/fake-dom.js'
import { pathFor } from '../router.js'
import { disarm } from '../views/two-press.js'
import { standardsView } from '../views/standards.js'
import type { IntegrationRow, PackageCard, PageContext, Snapshot, TypeInfo } from '../types.js'

// There is no DOM under vitest: a document that builds elements and text is enough to read the list back and press its controls.
beforeEach(() => {
  Object.assign(FakeNode.prototype, { focus: () => {} })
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
  disarm()
  vi.unstubAllGlobals()
})

const INFO: TypeInfo = { type: 'standard', label: 'Standards', blurb: 'Codes.' }

/** The module facts main sends with the row of an official code. */
function moduleOf (code: string): IntegrationRow['module'] {
  const official = OFFICIAL_MODULES.find((module) => module.code === code)
  if (official === undefined) return undefined
  return { kind: official.kind, ...(official.nodeKind === undefined ? {} : { nodeKind: official.nodeKind }), ...(official.browserOnly === true ? { browserOnly: true as const } : {}), ...(official.coreAnswered === true ? { coreAnswered: true as const } : {}) }
}

function row (code: string, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  const module = moduleOf(code)
  return { id: `builtin:std-${code}`, ...(module === undefined ? {} : { module }), key: 'standard', type: 'standard', name: `Meaning of ${code}`, code, builtIn: true, icon: 'orivon', state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

const ROWS = [
  row('ETH_NET_0_1'), row('BTC_NET_0_1'), row('NAMES_0_1'), row('NAMES_0_2', { state: 'off' }), row('IPFS_0_1'), row('TICK_0_1', { id: 'https://site.example#tick', builtIn: false, site: 'site.example' })
]

const CARD = { name: 'orivon.components', title: 'Orivon Components', builtIn: true, verified: false, hasGui: false, members: ROWS.map((each) => ({ type: 'standard', name: each.name, entry: each.id })) } as PackageCard

interface Drawn {
  readonly root: FakeNode
  readonly asked: Array<{ type: string, body: Record<string, unknown> }>
  readonly said: Array<string | null>
  readonly announced: string[]
  readonly navigated: string[]
  readonly refreshed: () => number
  readonly view: ReturnType<typeof standardsView>
  readonly redraw: (rows?: IntegrationRow[]) => void
}

function draw (rows: IntegrationRow[] = ROWS, options: { cards?: PackageCard[], reply?: unknown, isPrivate?: boolean } = {}): Drawn {
  const asked: Array<{ type: string, body: Record<string, unknown> }> = []
  const said: Array<string | null> = []
  const announced: string[] = []
  const navigated: string[] = []
  let refreshes = 0
  const view = standardsView()
  const root = new FakeNode('div')
  const redraw = (shown: IntegrationRow[] = rows): void => {
    const snapshot: Snapshot = { rows: shown, groups: [], gaps: [] }
    const ctx = {
      snapshot,
      isPrivate: options.isPrivate === true,
      keepRows: false,
      packages: { cards: options.cards ?? [CARD], refresh: async () => await Promise.resolve(false) },
      request: async (type: string, body: Record<string, unknown>) => { asked.push({ type, body }); return await Promise.resolve(options.reply ?? { ok: true }) },
      say: (words: string | null) => { said.push(words) },
      announce: (words: string) => { announced.push(words) },
      navigate: (path: string) => { navigated.push(path) },
      refresh: () => { refreshes += 1 },
      repaint: () => {}
    } as unknown as PageContext
    view.render(root as unknown as HTMLElement, INFO, ctx, { view: 'type', type: 'standard' })
  }
  redraw()
  return { root, asked, said, announced, navigated, refreshed: () => refreshes, view, redraw }
}

const all = (root: FakeNode, className: string): FakeNode[] => root.querySelectorAll(`.${className}`)
/** The first node of `tag` under `node`; the stand-in's selectors know classes only. */
function tagged (node: FakeNode | undefined, tag: string): (FakeNode & { checked?: boolean, onchange?: () => void }) | null {
  for (const kid of node?.kids ?? []) {
    const found = kid.tag === tag ? kid : tagged(kid, tag)
    if (found !== null) return found
  }
  return null
}
const press = (node: FakeNode | undefined): void => { (node as unknown as { onclick?: () => void }).onclick?.() }
const codesShown = (root: FakeNode): string[] => all(root, 'std-cd').map((code) => code.textContent)
const headOf = (root: FakeNode, label: string): FakeNode | undefined => all(root, 'std-sh').find((button) => button.textContent === label)
const cardOf = (root: FakeNode, name: string): FakeNode | undefined => all(root, 'std-gc').find((card) => all(card, 'std-gb')[0]?.kids[0]?.textContent === name)
const filterOf = (root: FakeNode): FakeNode => all(root, 'std-input')[0] as FakeNode
const strip = (root: FakeNode): string => all(root, 'path-strip')[0]?.attrs.get('aria-label') ?? ''

const disabled = (button: FakeNode): boolean => (button as FakeNode & { disabled?: boolean }).disabled === true

describe('the Standards list', () => {
  it('draws a row for each code in the order of its groups, the code first as a link to the standard\'s own page', () => {
    const { root } = draw()
    expect(codesShown(root)).toEqual(['BTC_NET_0_1', 'ETH_NET_0_1', 'NAMES_0_1', 'NAMES_0_2', 'IPFS_0_1', 'TICK_0_1'])
    expect(all(root, 'std-cd').every((code) => code.tag === 'a' && code.classes.has('mono'))).toBe(true)
    expect(all(root, 'std-row')).toHaveLength(6)
  })

  it('says what each column holds: group, meaning, package, origin and status, and the mark of Orivon in front of a built-in code', () => {
    const { root } = draw()
    const first = all(root, 'std-row')[0] as FakeNode
    const cells = all(first, 'std-td').map((cell) => cell.textContent)
    expect(cells.slice(0, 5)).toEqual(['Networks', 'BTC_NET_0_1', 'Meaning of BTC_NET_0_1', 'Orivon Components', 'Built in'])
    expect(cells[5]).toBe('On')
    expect(all(first, 'std-mk')).toHaveLength(1)
    const installed = all(root, 'std-row')[5] as FakeNode
    expect(all(installed, 'std-td').map((cell) => cell.textContent).slice(0, 5)).toEqual(['Other', 'TICK_0_1', 'Meaning of TICK_0_1', 'Orivon Components', 'site.example'])
  })

  it('draws the Package column once the packages are read, and an empty one before', () => {
    const { root } = draw(ROWS, { cards: [] })
    expect(all(root, 'std-pk')).toHaveLength(0)
  })

  it('opens the standard\'s page from its code and its package\'s Info page from its package, without leaving the page', () => {
    const { root, navigated } = draw()
    const prevented: boolean[] = []
    const run = (node: FakeNode | undefined): void => { (node as unknown as { onclick?: (event: { preventDefault: () => void }) => void }).onclick?.({ preventDefault: () => { prevented.push(true) } }) }
    run(all(root, 'std-cd')[0])
    run(all(root, 'std-pk')[0])
    expect(navigated).toEqual([pathFor({ view: 'entry', id: 'builtin:std-BTC_NET_0_1' }), pathFor({ view: 'package', name: 'orivon.components' })])
    expect(prevented).toHaveLength(2)
  })

  it('shows a code that is off with its status Off and its switch off, and says how the codes decide', () => {
    const { root } = draw()
    const off = all(root, 'std-row').find((each) => each.classes.has('off')) as FakeNode
    expect(all(off, 'std-hl')[0]?.textContent).toBe('Off')
    expect(all(off, 'std-hl')[0]?.classes.has('dim')).toBe(true)
    expect(all(root, 'std-big')[0]?.textContent).toBe('5 of 6 on')
    expect(all(root, 'std-hn')[0]?.textContent).toBe('Off: NAMES_0_2. Everything else can be asked for.')
  })

  it('draws the line under a row whose standard is off and still held, spanning the row and under the code, and under no other row', () => {
    const rows = ROWS.map((each) => each.code === 'NAMES_0_2' ? { ...each, held: { sites: 2, integrations: 1 } } : each.code === 'ETH_NET_0_1' ? { ...each, held: { sites: 1, integrations: 0 } } : each)
    const { root } = draw(rows)
    const lines = all(root, 'std-row').map((each) => all(each, 'std-c-held').map((line) => line.textContent))
    // ETH_NET_0_1 is on: a count main sent for it is not drawn, since a standard that is on stopped nobody.
    expect(lines.filter((line) => line.length > 0)).toEqual([['Stopped for 2 sites and 1 integration holding a grant of it.']])
    const row = all(root, 'std-row').find((each) => all(each, 'std-c-held').length > 0) as FakeNode
    expect(all(row, 'std-cd')[0]?.textContent).toBe('NAMES_0_2')
    expect(all(row, 'std-hl')[0]?.textContent).toBe('Off')
    expect(all(row, 'std-c-held')[0]?.attrs.get('role')).toBe('cell')
  })

  it('draws no line while no off standard is held', () => {
    expect(all(draw().root, 'std-c-held')).toHaveLength(0)
  })

  it('reads the path of the first code that is off: the switch, then refused', () => {
    const { root } = draw()
    expect(strip(root)).toBe('Path of a request: A site asks for NAMES_0_2, it is off, so the request is refused.')
    expect(all(root, 'path-chip').map((chip) => chip.classes.has('miss') ? 'miss' : chip.classes.has('skipped') ? 'skipped' : 'other')).toEqual(['other', 'skipped', 'miss'])
  })

  it('draws no Web3 mark on a row, which is a code and no integration', () => {
    const { root } = draw()
    expect(all(root, 'web3-mark')).toHaveLength(0)
    expect(all(root, 'row-marks')).toHaveLength(0)
  })

  it('says nothing is here, and no table, when the registry holds no standard', () => {
    const { root } = draw([])
    expect(all(root, 'std-table')).toHaveLength(0)
    expect(root.textContent).toContain('Nothing here yet')
  })

  it('draws no mark on a verdict that lands, so the table it has stays', () => {
    const { view } = draw()
    expect(view.remark?.({ rows: [], groups: [], gaps: [] }, INFO)).toBe(true)
  })
})

describe('the switch', () => {
  it('is the switch of every list: it asks main to set the row\'s state, and says it was done', async () => {
    const { root, asked, announced, refreshed } = draw()
    const input = tagged(all(root, 'std-row')[0], 'input') as FakeNode & { checked?: boolean, onchange?: () => void }
    expect(input.attrs.get('aria-label')).toBe('BTC_NET_0_1 is on')
    input.checked = false
    input.onchange?.()
    expect(asked).toEqual([{ type: 'setState', body: { id: 'builtin:std-BTC_NET_0_1', key: 'standard', state: 'off' } }])
    await vi.waitFor(() => { expect(announced).toEqual(['BTC_NET_0_1 is now off']) })
    expect(refreshed()).toBe(1)
  })

  it('is left off a code Orivon turned off, which an installed standard replaces with Remove and a built-in with nothing', () => {
    const revoked = [row('ETH_NET_0_1', { state: 'off', turnedOff: 'revoked' }), row('TICK_0_1', { id: 'https://site.example#tick', builtIn: false, site: 'site.example', state: 'off', turnedOff: 'revoked' })]
    const { root } = draw(revoked)
    const [builtIn, own] = all(root, 'std-row')
    expect(tagged(builtIn, 'input')).toBeNull()
    expect(all(builtIn as FakeNode, 'btn')).toHaveLength(0)
    expect(tagged(own, 'input')).toBeNull()
    expect(all(own as FakeNode, 'btn').map((button) => button.textContent)).toEqual(['Remove'])
    expect(all(builtIn as FakeNode, 'std-hl')[0]?.textContent).toBe('Turned off')
    expect(all(builtIn as FakeNode, 'std-hl')[0]?.title).toBe('Turned off by Orivon: revoked')
  })
})

describe('the group cards', () => {
  it('say how many of each group are on, over a bar, and filter the table to the group when the name is pressed', () => {
    const { root, announced } = draw()
    expect(all(root, 'std-gb').map((button) => button.textContent)).toEqual(['Networks2 of 2 on', 'Names1 of 2 on', 'Storage1 of 1 on', 'Other1 of 1 on'])
    expect(all(root, 'std-gbar')).toHaveLength(4)
    press(all(cardOf(root, 'Names') as FakeNode, 'std-gb')[0])
    expect(codesShown(root)).toEqual(['NAMES_0_1', 'NAMES_0_2'])
    expect(all(root, 'std-gc').map((card) => card.classes.has('sel'))).toEqual([false, true, false, false])
    expect(all(root, 'std-gb')[1]?.attrs.get('aria-pressed')).toBe('true')
    expect(announced).toEqual(['Showing Names'])
    press(all(cardOf(root, 'Names') as FakeNode, 'std-gb')[0])
    expect(codesShown(root)).toHaveLength(6)
    expect(announced.at(-1)).toBe('Showing every group')
  })

  it('turn on every code of the group that is off, one request after another, then read the registry once', async () => {
    const rows = [row('NAMES_0_1', { state: 'off' }), row('NAMES_0_2', { state: 'off' }), row('NAMES_0_3')]
    const { root, asked, announced, refreshed, said } = draw(rows)
    const button = all(cardOf(root, 'Names') as FakeNode, 'std-ga')[0] as FakeNode
    expect(disabled(button)).toBe(false)
    press(button)
    await vi.waitFor(() => { expect(announced).toEqual(['Every standard in Names is on']) })
    expect(asked).toEqual([
      { type: 'setState', body: { id: 'builtin:std-NAMES_0_1', key: 'standard', state: 'on' } },
      { type: 'setState', body: { id: 'builtin:std-NAMES_0_2', key: 'standard', state: 'on' } }
    ])
    expect(refreshed()).toBe(1)
    expect(said).toEqual([null])
  })

  it('is disabled for a group that has all of its codes on, and sends nothing when pressed', () => {
    const { root, asked } = draw([row('NAMES_0_1'), row('BTC_NET_0_1', { state: 'off' })])
    const names = all(cardOf(root, 'Names') as FakeNode, 'std-ga')[0] as FakeNode
    expect(disabled(names)).toBe(true)
    press(names)
    expect(asked).toEqual([])
    expect(disabled(all(cardOf(root, 'Networks') as FakeNode, 'std-ga')[0] as FakeNode)).toBe(false)
  })

  it('stops at a refusal, says why, and still reads the registry', async () => {
    const rows = [row('NAMES_0_1', { state: 'off' }), row('NAMES_0_2', { state: 'off' })]
    const { root, asked, said, refreshed, announced } = draw(rows, { reply: { ok: false, reason: 'turned-off' } })
    press(all(cardOf(root, 'Names') as FakeNode, 'std-ga')[0])
    await vi.waitFor(() => { expect(refreshed()).toBe(1) })
    expect(asked).toHaveLength(1)
    expect(said).toHaveLength(1)
    expect(said[0]).not.toBeNull()
    expect(announced).toEqual([])
  })
})

describe('the filter and the sort', () => {
  it('narrows the table as the person types, counts what it shows, and moves the path to the first match', () => {
    const { root } = draw()
    const field = filterOf(root)
    field.value = 'names_0_1'
    field.fire('input')
    expect(codesShown(root)).toEqual(['NAMES_0_1'])
    expect(all(root, 'std-n')[0]?.textContent).toBe('Showing 1 of 6')
    expect(strip(root)).toBe('Path of a request: A site asks for NAMES_0_1, it is on, so it can be asked for.')
    expect(all(root, 'std-fc').map((button) => button.textContent)).toEqual(['Clear filters'])
  })

  it('says no standard matches, and keeps the table, when nothing does', () => {
    const { root } = draw()
    filterOf(root).value = 'zzz'
    filterOf(root).fire('input')
    expect(all(root, 'std-row')).toHaveLength(0)
    expect(all(root, 'std-empty')[0]?.textContent).toBe('No standard matches the filter.')
    expect(all(root, 'std-n')[0]?.textContent).toBe('Showing 0 of 6')
  })

  it('clears the words and the group together with one press', () => {
    const { root, announced } = draw()
    filterOf(root).value = 'names'
    filterOf(root).fire('input')
    press(all(cardOf(root, 'Names') as FakeNode, 'std-gb')[0])
    press(all(root, 'std-fc')[0])
    expect(filterOf(root).value).toBe('')
    expect(codesShown(root)).toHaveLength(6)
    expect(all(root, 'std-fc')).toHaveLength(0)
    expect(announced.at(-1)).toBe('Filters cleared')
  })

  it('sorts by the column pressed, says so in its words and in the head\'s aria-sort, and sorts the other way at the next press', () => {
    const { root, announced } = draw()
    const sortOf = (): string[] => all(root, 'std-hd').map((head) => head.attrs.get('aria-sort') ?? '-')
    expect(sortOf()).toEqual(['ascending', 'none', 'none', 'none', 'none', 'none', '-'])
    press(headOf(root, 'Standard'))
    expect(sortOf()).toEqual(['none', 'ascending', 'none', 'none', 'none', 'none', '-'])
    expect(codesShown(root)).toEqual(['BTC_NET_0_1', 'ETH_NET_0_1', 'IPFS_0_1', 'NAMES_0_1', 'NAMES_0_2', 'TICK_0_1'])
    press(headOf(root, 'Standard'))
    expect(codesShown(root)).toEqual(['TICK_0_1', 'NAMES_0_2', 'NAMES_0_1', 'IPFS_0_1', 'ETH_NET_0_1', 'BTC_NET_0_1'])
    expect(announced).toEqual(['Sorted by Standard, ascending', 'Sorted by Standard, descending'])
    expect(all(root, 'std-hint')[0]?.textContent).toBe('Sorted by Standard, descending. A group name filters the table.')
  })

  it('has a head for the switch that does not sort', () => {
    const { root } = draw()
    expect(all(root, 'std-sh')).toHaveLength(6)
    expect(all(root, 'std-hd').at(-1)?.textContent).toBe('Switch')
  })

  it('keeps what was asked of the table while a change main announced draws it again, and forgets it when the page is left', () => {
    const { root, view, redraw } = draw()
    filterOf(root).value = 'names'
    filterOf(root).fire('input')
    redraw([row('NAMES_0_1', { state: 'off' }), row('NAMES_0_2'), row('ETH_0_1')])
    expect(codesShown(root)).toEqual(['NAMES_0_1', 'NAMES_0_2'])
    expect(filterOf(root).value).toBe('names')
    view.leave?.()
    redraw()
    expect(codesShown(root)).toHaveLength(6)
    expect(filterOf(root).value).toBe('')
  })

  it('writes the table so a screen reader reads rows, columns and cells, and the box that scrolls it can be reached by the keyboard', () => {
    const { root } = draw()
    const table = all(root, 'std-table')[0] as FakeNode
    expect(table.attrs.get('role')).toBe('table')
    expect(table.attrs.get('aria-label')).toBe('Standards, one row per code')
    expect(all(root, 'std-th')[0]?.attrs.get('role')).toBe('row')
    expect(all(root, 'std-row').every((each) => each.attrs.get('role') === 'row')).toBe(true)
    expect(all(root, 'std-tw')[0]?.tabIndex).toBe(0)
  })
})
