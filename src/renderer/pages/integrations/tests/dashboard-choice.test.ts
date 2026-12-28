import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { EntryState, IntegrationRow, PageContext } from '../types.js'
import { choiceState, choicesOf, dashboardChoice, dashboardView } from '../views/dashboard.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what a draw of the choice shows.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => {
  dashboardView.leave?.()
  vi.unstubAllGlobals()
})

const NEW_TAB = 'builtin:newtab'
const FIRST = 'https://first.eth#home'
const SECOND = 'https://second.eth#home'

function row (id: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'dashboard', type: 'dashboard', name: id, builtIn: id === NEW_TAB, state: 'idle' as EntryState, order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

/** The three dashboards main lists, `inUse` being the one that is on. */
const listed = (inUse: string = NEW_TAB, extra: Record<string, Partial<IntegrationRow>> = {}): IntegrationRow[] =>
  [NEW_TAB, FIRST, SECOND].map((id, order) => row(id, order, { state: id === inUse ? 'on' : 'idle', ...extra[id] }))

interface Sent { readonly type: string, readonly body: object }

function contextOf (rows: readonly IntegrationRow[], sent: Sent[] = [], reply: Promise<unknown> = Promise.resolve({ ok: true })): PageContext {
  return {
    snapshot: { rows, groups: [], gaps: [] },
    isPrivate: false,
    announce: () => {},
    say: () => {},
    refresh: () => {},
    request: async (type: string, body?: object) => { sent.push({ type, body: body ?? {} }); return await reply }
  } as unknown as PageContext
}

/** One draw of the choice: its radios by the row they pick, and its Use button. */
function draw (ctx: PageContext): { radios: Map<string, FakeNode>, use: FakeNode } {
  const wrap = dashboardChoice(ctx) as unknown as FakeNode
  const [list, use] = wrap.kids as [FakeNode, FakeNode]
  const radios = new Map<string, FakeNode>()
  for (const label of list.querySelectorAll('.dashboard-choice-row')) {
    const input = label.kids[0] as FakeNode & { value: string }
    radios.set(input.value, input)
  }
  return { radios, use: use as FakeNode & { disabled: boolean } }
}

const checkedOf = (radios: Map<string, FakeNode>): string[] => [...radios].filter(([, input]) => (input as FakeNode & { checked: boolean }).checked).map(([id]) => id)
const disabled = (use: FakeNode): boolean => (use as FakeNode & { disabled: boolean }).disabled

/** The person ticks a radio, the way the browser does: it becomes the checked one of its group and the page hears the change. */
function pick (radios: Map<string, FakeNode>, id: string): void {
  for (const [other, input] of radios) (input as FakeNode & { checked: boolean }).checked = other === id
  ;(radios.get(id) as FakeNode & { onchange: () => void }).onchange()
}

const press = (use: FakeNode): void => { (use as FakeNode & { onclick: () => void }).onclick() }
const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('the dashboard choice across a draw main announced', () => {
  it('starts on the one in use with Use off', () => {
    const { radios, use } = draw(contextOf(listed()))
    expect(checkedOf(radios)).toEqual([NEW_TAB])
    expect(disabled(use)).toBe(true)
  })

  it('keeps the row the person picked and Use on when the page draws again before Use is pressed', () => {
    const first = draw(contextOf(listed()))
    pick(first.radios, FIRST)
    expect(disabled(first.use)).toBe(false)
    const again = draw(contextOf(listed()))
    expect(checkedOf(again.radios)).toEqual([FIRST])
    expect(disabled(again.use)).toBe(false)
  })

  it('keeps the pick over several draws, and a pick of Orivon\'s own back from another one leaves Use off', () => {
    const first = draw(contextOf(listed()))
    pick(first.radios, SECOND)
    draw(contextOf(listed()))
    const third = draw(contextOf(listed()))
    expect(checkedOf(third.radios)).toEqual([SECOND])
    pick(third.radios, NEW_TAB)
    const last = draw(contextOf(listed()))
    expect(checkedOf(last.radios)).toEqual([NEW_TAB])
    expect(disabled(last.use)).toBe(true)
  })

  it('falls back to the one in use when the picked row is no longer offered', () => {
    pick(draw(contextOf(listed())).radios, SECOND)
    const gone = draw(contextOf(listed().filter((each) => each.id !== SECOND)))
    expect(checkedOf(gone.radios)).toEqual([NEW_TAB])
    expect(disabled(gone.use)).toBe(true)
    const back = draw(contextOf(listed()))
    expect(checkedOf(back.radios)).toEqual([NEW_TAB])
  })

  it('shows the pick as the one in use when it became the dashboard, and does not bring it back after another becomes the dashboard', () => {
    pick(draw(contextOf(listed())).radios, FIRST)
    const used = draw(contextOf(listed(FIRST)))
    expect(checkedOf(used.radios)).toEqual([FIRST])
    expect(disabled(used.use)).toBe(true)
    const moved = draw(contextOf(listed(SECOND)))
    expect(checkedOf(moved.radios)).toEqual([SECOND])
    expect(disabled(moved.use)).toBe(true)
  })

  it('keeps a pick that Orivon turned off, with Use off', () => {
    pick(draw(contextOf(listed())).radios, FIRST)
    const off = draw(contextOf(listed(NEW_TAB, { [FIRST]: { turnedOff: 'Its page did not load' } })))
    expect(checkedOf(off.radios)).toEqual([FIRST])
    expect(disabled(off.use)).toBe(true)
  })

  it('starts again from the one in use once the place is left', () => {
    pick(draw(contextOf(listed())).radios, FIRST)
    dashboardView.leave?.()
    const fresh = draw(contextOf(listed()))
    expect(checkedOf(fresh.radios)).toEqual([NEW_TAB])
    expect(disabled(fresh.use)).toBe(true)
  })

  it('forgets a pick while fewer than two dashboards are offered', () => {
    pick(draw(contextOf(listed())).radios, FIRST)
    expect(dashboardChoice(contextOf(listed().slice(0, 1)))).toBeNull()
    expect(checkedOf(draw(contextOf(listed())).radios)).toEqual([NEW_TAB])
  })
})

describe('which rows a new tab can open', () => {
  it('leaves out the page of a package and a widget a site offers, and keeps the dashboards a person can choose', () => {
    const page = row('https://pack.eth#records', 1, { key: 'page:records' })
    const widget = row('https://widgets.eth#clock', 2, { key: 'widget:clock', widget: true })
    expect(choicesOf([...listed(), page, widget]).map((each) => each.id)).toEqual([NEW_TAB, FIRST, SECOND])
  })
})

describe('Use across a draw', () => {
  it('asks for the picked row, and stays off through a draw until main answers', async () => {
    const sent: Sent[] = []
    let answer: (value: unknown) => void = () => {}
    const reply = new Promise((resolve) => { answer = resolve })
    const first = draw(contextOf(listed(), sent, reply))
    pick(first.radios, FIRST)
    press(first.use)
    expect(sent).toEqual([{ type: 'useDashboard', body: { id: FIRST, key: 'dashboard' } }])
    expect(disabled(first.use)).toBe(true)
    const meanwhile = draw(contextOf(listed(), sent, reply))
    expect(checkedOf(meanwhile.radios)).toEqual([FIRST])
    expect(disabled(meanwhile.use)).toBe(true)
    answer({ ok: false, reason: 'declined' })
    await settle()
    const refused = draw(contextOf(listed(), sent, reply))
    expect(checkedOf(refused.radios)).toEqual([FIRST])
    expect(disabled(refused.use)).toBe(false)
  })

  it('asks for the row picked last, not the one drawn first', () => {
    const sent: Sent[] = []
    const first = draw(contextOf(listed(), sent))
    pick(first.radios, FIRST)
    pick(first.radios, SECOND)
    press(first.use)
    expect(sent.map((each) => each.body)).toEqual([{ id: SECOND, key: 'dashboard' }])
  })

  it('is free again when the person picks, even if main never answered', () => {
    const first = draw(contextOf(listed(), [], new Promise(() => {})))
    pick(first.radios, FIRST)
    press(first.use)
    const meanwhile = draw(contextOf(listed()))
    expect(disabled(meanwhile.use)).toBe(true)
    pick(meanwhile.radios, SECOND)
    expect(disabled(meanwhile.use)).toBe(false)
  })
})

describe('choiceState', () => {
  const rows = listed(FIRST)

  it('answers the row in use when nothing is pending, and a pending pick that is offered and not in use', () => {
    expect(choiceState(rows, { pick: null, using: false })).toMatchObject({ active: { id: FIRST }, picked: { id: FIRST }, canUse: false })
    expect(choiceState(rows, { pick: SECOND, using: false })).toMatchObject({ active: { id: FIRST }, picked: { id: SECOND }, canUse: true })
  })

  it('answers the row in use for a pick that is not offered, and no Use while one is pressed', () => {
    expect(choiceState(rows, { pick: 'https://gone.eth#home', using: false })).toMatchObject({ picked: { id: FIRST }, canUse: false })
    expect(choiceState(rows, { pick: SECOND, using: true }).canUse).toBe(false)
  })

  it('answers the first row when none is on', () => {
    expect(choiceState(listed('nothing'), { pick: null, using: false }).active.id).toBe(NEW_TAB)
  })
})

describe('what a new tab can open', () => {
  it('lists neither the page a package shows nor a widget, which main refuses as a choice', () => {
    const page = row('https://ens.eth#ens-records', 3, { key: 'page:ens-records', state: 'on' })
    const widget = row('https://first.eth#widget:clock', 4, { key: 'widget:clock', widget: true, state: 'on' })
    expect(choicesOf([...listed(), page, widget]).map((each) => each.id)).toEqual([NEW_TAB, FIRST, SECOND])
    const { radios } = draw(contextOf([...listed(), page, widget]))
    expect([...radios.keys()]).toEqual([NEW_TAB, FIRST, SECOND])
  })
})
