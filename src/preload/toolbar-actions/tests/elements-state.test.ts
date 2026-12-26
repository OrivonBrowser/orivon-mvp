import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, settle } from './fake-dom.js'

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const C = 'c'.repeat(32)
const DEFAULT = 'orivon-extensions-default'

const action = (id: string, over: object = {}): object => ({ id, letter: 'X', tabs: {}, ...over })
const state = (actions: object[], activeTabId: number | undefined = 7): object => ({ ...(activeTabId === undefined ? {} : { activeTabId }), actions })

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('the list and its session', () => {
  it('watches its session and reads the state when it enters the page, once, and stops when it leaves', async () => {
    const p = page()
    const list = p.list({ partition: DEFAULT })
    list.connectedCallback()
    expect(p.calls).toEqual([['watch', DEFAULT]])
    expect(p.questions.map((q) => q.session)).toEqual([DEFAULT])
    list.attached = false
    list.disconnectedCallback()
    expect(p.calls.at(-1)).toEqual(['unwatch', DEFAULT])
    await p.answer(state([action(A)]))
    expect(p.buttons(list)).toEqual([])
  })

  it('asks for its own session with no partition, or an empty one', () => {
    const p = page()
    p.list()
    p.list({ partition: '' })
    expect(p.questions.map((q) => q.session)).toEqual(['_self', '_self'])
  })

  it('watches a session once for the whole page', () => {
    const p = page()
    const one = p.list({ partition: DEFAULT })
    const two = p.list({ partition: DEFAULT })
    expect(p.calls).toEqual([['watch', DEFAULT]])
    one.attached = false
    one.disconnectedCallback()
    expect(p.calls).toEqual([['watch', DEFAULT]])
    two.attached = false
    two.disconnectedCallback()
    expect(p.calls.at(-1)).toEqual(['unwatch', DEFAULT])
  })

  it('keeps watching when it is moved within the page', () => {
    const p = page()
    const list = p.list({ partition: DEFAULT })
    list.disconnectedCallback()
    list.connectedCallback()
    expect(p.calls).toEqual([['watch', DEFAULT]])
  })

  it('moves to another session: watches it, stops watching the old one, and reads it', () => {
    const p = page()
    const list = p.list({ partition: DEFAULT })
    list.partition = 'persist:work'
    expect(p.calls).toEqual([['watch', DEFAULT], ['watch', 'persist:work'], ['unwatch', DEFAULT]])
    expect(p.questions.at(-1)?.session).toBe('persist:work')
    list.partition = null
    expect(list.getAttribute('partition')).toBeNull()
    expect(p.questions.at(-1)?.session).toBe('_self')
  })

  it('reads again for a new tab or alignment, and not for the same value', () => {
    const p = page()
    const list = p.list()
    list.tab = 3
    list.alignment = 'right'
    expect(p.questions).toHaveLength(3)
    list.tab = 3
    list.alignment = 'right'
    expect(p.questions).toHaveLength(3)
  })

  it('reads every watched session again when told the buttons changed', () => {
    const p = page()
    p.list({ partition: DEFAULT })
    p.list({ partition: 'persist:work' })
    p.change()
    expect(p.questions.slice(2).map((q) => q.session)).toEqual([DEFAULT, 'persist:work'])
  })

  it('has a tab property that reads null for anything but a whole number', () => {
    const p = page()
    const list = p.list()
    expect(list.tab).toBeNull()
    list.setAttribute('tab', '1.5')
    expect(list.tab).toBeNull()
    list.tab = 4
    expect(list.tab).toBe(4)
    list.tab = 'x' as unknown as number
    expect(list.getAttribute('tab')).toBeNull()
  })
})

describe('the buttons a state draws', () => {
  it('are direct children of the shadow tree after its style, one per action, in order', async () => {
    const p = page()
    const list = p.list({ partition: DEFAULT })
    await p.answer(state([action(B), action(A)]))
    expect(list.root!.children.map((child) => child.tagName)).toEqual(['style', 'button', 'button'])
    const [first] = p.buttons(list)
    expect(p.buttons(list).map((b) => b.id)).toEqual([B, A])
    expect(Object.fromEntries(first!.attributes)).toEqual({ id: B, class: 'action', part: 'action', tab: '7', partition: DEFAULT })
    expect(first!.type).toBe('button')
    expect(first as unknown).toMatchObject({ tab: 7, partition: DEFAULT, alignment: '' })
    expect(list.getAttribute('role')).toBeNull()
  })

  it('keep their nodes, move only those out of place, and leave with their action', async () => {
    const p = page()
    const list = p.list()
    await p.answer(state([action(A), action(C)]))
    const [a, c] = p.buttons(list)
    list.root!.moves.length = 0
    p.change()
    await p.answer(state([action(A), action(C)]))
    expect(list.root!.moves).toEqual([])
    p.change()
    await p.answer(state([action(A), action(B), action(C)]))
    expect(list.root!.moves).toEqual([B])
    expect(p.buttons(list)).toEqual([a, expect.anything(), c])
    p.change()
    await p.answer(state([action(C)]))
    expect(p.buttons(list)).toEqual([c])
  })

  it('take no id that is not an extension id', async () => {
    const p = page()
    const list = p.list()
    await p.answer(state([action('extensions-menu-btn'), action(`${A}"]`), action(A), action(A)]))
    expect(p.buttons(list).map((b) => b.id)).toEqual([A])
  })

  it('speak for the list tab when it has one, else the active tab, else -1', async () => {
    const p = page()
    const list = p.list({ tab: '3' })
    await p.answer(state([action(A)]))
    expect(p.buttons(list)[0]!.getAttribute('tab')).toBe('3')
    list.tab = -5
    await p.answer(state([action(A)]))
    expect(p.buttons(list)[0]!.getAttribute('tab')).toBe('7')
    list.tab = null
    await p.answer({ actions: [action(A)] })
    expect(p.buttons(list)[0]!.getAttribute('tab')).toBe('-1')
  })

  it('carry the new session name only once its state has arrived', async () => {
    const p = page()
    const list = p.list({ partition: DEFAULT })
    await p.answer(state([action(A)]))
    const button = p.buttons(list)[0]!
    list.partition = 'persist:work'
    expect(button.getAttribute('partition')).toBe(DEFAULT)
    await p.answer(state([action(A)]))
    expect(button.getAttribute('partition')).toBe('persist:work')
    expect(p.buttons(list)[0]).toBe(button)
  })

  it('are never drawn from a late answer for the session left behind', async () => {
    const p = page()
    const list = p.list({ partition: DEFAULT })
    list.partition = 'persist:work'
    await p.answer(state([action(B)]), 1)
    await p.answer(state([action(A)]), 0)
    expect(p.buttons(list).map((b) => b.id)).toEqual([B])
  })

  it('do not go back to an older answer that arrives after a newer one', async () => {
    const p = page()
    const list = p.list()
    p.change()
    await p.answer(state([action(B)]), 1)
    await p.answer(state([action(A)]), 0)
    expect(p.buttons(list).map((b) => b.id)).toEqual([B])
  })

  it('are all removed when the session answers nothing', async () => {
    const p = page()
    const list = p.list()
    await p.answer(state([action(A)]))
    list.partition = 'persist:none'
    await p.answer(undefined)
    expect(p.buttons(list)).toEqual([])
  })

  it('stay after a failed read of the same session, go after one of another, and the failure is logged', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const p = page()
    const list = p.list()
    await p.answer(state([action(A)]))
    p.change()
    p.questions.at(-1)!.fail(new Error('no'))
    await settle()
    expect(p.buttons(list)).toHaveLength(1)
    list.partition = 'persist:work'
    p.questions.at(-1)!.fail(new Error('refused'))
    await settle()
    expect(p.buttons(list)).toEqual([])
    expect(error).toHaveBeenCalledTimes(2)
  })
})

describe('a click', () => {
  it('is sent to the session the button was drawn from, with where the button is', async () => {
    const p = page()
    const list = p.list({ partition: DEFAULT })
    await p.answer(state([action(A)]))
    p.buttons(list)[0]!.fire('click')
    list.partition = 'persist:work'
    list.alignment = 'bottom right'
    p.buttons(list)[0]!.fire('click')
    const press = { kind: 'click', extensionId: A, tabId: 7, anchor: { x: 10, y: 20, width: 32, height: 30 } }
    expect(p.presses).toEqual([[DEFAULT, press], [DEFAULT, { ...press, alignment: 'bottom right' }]])
  })

  it('goes to the own session with no partition, and says -1 for no tab', async () => {
    const p = page()
    const list = p.list()
    await p.answer({ actions: [action(A)] })
    p.buttons(list)[0]!.fire('click')
    expect(p.presses[0]).toEqual(['_self', expect.objectContaining({ tabId: -1 })])
  })

  it('of the right button asks for the menu, and no page listener sees it', async () => {
    const p = page()
    const list = p.list()
    await p.answer(state([action(A)]))
    const event = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }
    p.buttons(list)[0]!.fire('contextmenu', event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopImmediatePropagation).toHaveBeenCalled()
    expect(p.presses[0]![1].kind).toBe('contextmenu')
    expect([...p.buttons(list)[0]!.listeners.keys()]).toEqual(['click', 'contextmenu'])
  })
})
