import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuestionView } from '../../../../main/shell/question/question-spec.js'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { Overlay } from '../../kit.js'
import { questionPage } from '../page.js'

const GUARD_MS = 500
const SWITCH = 'Give this site an address of its own'

const question = (over: Partial<QuestionView> = {}): QuestionView => ({
  id: 'q1', kind: 'consent', title: undefined, message: 'Connect your wallet?', detail: undefined, warning: false, origin: 'https://a.example',
  buttons: ['Only this time', 'Always', 'Not now'], cancelId: 2, guarded: [0, 1], doublePress: [], doublePressWhenRisky: [], doubleNote: '',
  doublePressMs: 1500, focus: 'dialog', input: undefined, checkboxLabel: SWITCH, choices: undefined, choicesNote: undefined, risk: undefined, badge: undefined,
  facts: [], options: undefined, guardMs: GUARD_MS, ...over
})

type Box = FakeNode & { checked: boolean }

function rig () {
  vi.stubGlobal('document', {
    createElement: (tag: string) => Object.assign(new FakeNode(tag), { focus: () => {}, select: () => {} }),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
  const content = new FakeNode('div')
  const listeners: Array<(event: unknown) => void> = []
  const request = vi.fn((_command: unknown) => Promise.resolve(undefined))
  const overlay = {
    name: 'question', platform: 'linux', request, close: vi.fn(), closeOnBlur: vi.fn(),
    onEvent: (listener: (event: unknown) => void) => { listeners.push(listener); return () => {} }
  } as unknown as Overlay
  const mounted = questionPage.mount(content as unknown as HTMLElement, overlay)
  const box = (): Box => {
    const found = content.querySelector('.q-check')?.kids[0]
    if (found === undefined) throw new Error('no switch is drawn')
    return found as Box
  }
  const button = (index: number): FakeNode => {
    const found = content.querySelectorAll('.btn').find((each) => each.dataset['button'] === String(index))
    if (found === undefined) throw new Error(`no button ${String(index)}`)
    return found
  }
  const press = (index: number): void => { (button(index) as unknown as { onclick: (event: { detail: number }) => void }).onclick({ detail: 1 }) }
  const answers = (): Array<Record<string, unknown>> => request.mock.calls.map(([command]) => command as unknown as Record<string, unknown>).filter((command) => typeof command['button'] === 'number' && command['type'] === undefined)
  /** The page's own report that the question is drawn, answered, which starts the guard's clock. */
  const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
  const guardEnds = async (): Promise<void> => { await settle(); vi.advanceTimersByTime(GUARD_MS) }
  const redraw = (view: QuestionView): void => { for (const listener of listeners) listener({ type: 'redraw', view }) }
  return { content, mounted, box, press, answers, settle, guardEnds, redraw, root: () => content.kids[0] as FakeNode }
}

/** What the browser does with a click on a checkbox, which its label forwards to it: the tick flips unless a listener cancelled the click, and a change follows only when it flipped. */
function click (box: Box): void {
  let cancelled = false
  box.fire('click', { preventDefault: () => { cancelled = true } })
  if (cancelled) return
  box.checked = !box.checked
  box.fire('change')
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('the switch of a question, while the panel arms', () => {
  it('is not ticked by a click that lands inside the guard, and is ticked by one after it', async () => {
    const { mounted, box, press, answers, settle, guardEnds, root } = rig()
    mounted.shown(question())
    await settle()
    expect(root().classList.contains('arming')).toBe(true)

    click(box())
    expect(box().checked, 'a click inside the guard ticks nothing').toBe(false)

    await guardEnds()
    expect(root().classList.contains('arming')).toBe(false)
    click(box())
    expect(box().checked, 'a click after the guard ticks').toBe(true)
    press(0)
    expect(answers()).toMatchObject([{ id: 'q1', button: 0, checkbox: true }])
  })

  it('is not ticked, in the first frame of a drawn panel, before the page has told main it is drawn', () => {
    const { mounted, box, root } = rig()
    mounted.shown(question())
    expect(root().classList.contains('arming')).toBe(true)
    click(box())
    expect(box().checked).toBe(false)
  })

  it('stays as the person left it when a click lands in the guard that a redraw started over', async () => {
    const { mounted, box, press, answers, settle, guardEnds, redraw } = rig()
    mounted.shown(question())
    await guardEnds()
    click(box())
    expect(box().checked).toBe(true)

    redraw(question({ detail: 'A line that arrived late' }))
    expect(box().checked, 'the tick is kept across the redraw').toBe(true)
    await settle()
    click(box())
    expect(box().checked, 'a click in the guard the redraw started changes nothing, not even to take the tick back').toBe(true)

    await guardEnds()
    press(0)
    expect(answers()).toMatchObject([{ button: 0, checkbox: true }])
  })

  it('is guarded when a redraw brings it where a button was: drawn with no switch, a click in the new guard ticks nothing', async () => {
    const { mounted, content, box, press, answers, settle, guardEnds, redraw, root } = rig()
    mounted.shown(question({ checkboxLabel: undefined }))
    await guardEnds()
    expect(content.querySelector('.q-check')).toBeNull()

    redraw(question({ checkboxLabel: SWITCH, facts: ['Address: its own'] }))
    await settle()
    expect(root().classList.contains('arming')).toBe(true)
    click(box())
    expect(box().checked, 'the click that meant a button lands on the switch and does nothing').toBe(false)
    press(0)
    expect(answers(), 'a press in the guard goes to main, which starts the guard over, and carries no tick').toMatchObject([{ button: 0, checkbox: false }])

    await guardEnds()
    click(box())
    press(0)
    expect(answers()[1]).toMatchObject({ button: 0, checkbox: true })
  })
})
