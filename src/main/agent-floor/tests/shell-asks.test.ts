import { describe, expect, it } from 'vitest'
import type { Confirmation } from '../../shell/confirm-sheet/ask-confirmation.js'
import type { ConfirmAnswer } from '../../shell/confirm-sheet/confirm-spec.js'
import type { QuestionResult } from '../../shell/question/question-spec.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { NOT_NOW, GO_AHEAD, GO_AHEAD_EDITS } from '../plan-card.js'
import { createShellAgentAsks } from '../shell-asks.js'

const never = new AbortController().signal
const CARD = { agent: 'Helper', steps: [{ words: 'Keep files', fn: 'add', why: 'Keep it', asks: true }], changed: false }
const SPEC = { asker: { kind: 'internal' as const, label: 'AI agent: Helper' }, verb: 'keep files', code: 'IPFS_0_1', facts: { headline: 'h', rows: [], chips: [] }, operationScore: 'not rated' as const, risk: 'high' as const, body: { kind: 'shell' as const } }

const windowWith = (activeTabId: string | null, destroyed = false): ShellWindow => ({ window: { isDestroyed: () => destroyed }, tabs: { getState: () => ({ activeTabId }) } }) as unknown as ShellWindow

function rig (options: { window?: ShellWindow | undefined, pressed?: number, answer?: ConfirmAnswer } = {}) {
  const log = { asked: [] as unknown[], opened: [] as unknown[], finished: 0 }
  const asks = createShellAgentAsks({
    focused: () => 'window' in options ? options.window : windowWith('tab-1'),
    ask: async (target, spec): Promise<QuestionResult> => { log.asked.push({ target, spec }); return { response: options.pressed ?? GO_AHEAD, checkboxChecked: false } },
    open: (window, tabId, spec): Confirmation => {
      log.opened.push({ tabId, spec })
      return { answer: Promise.resolve(options.answer ?? 'confirm'), failed: async () => {}, finish: () => { log.finished += 1 } }
    }
  })
  return { asks, log }
}

describe('the plan card in the window the person uses', () => {
  it('is a yes only for the press on Go ahead', async () => {
    expect(await rig({ pressed: GO_AHEAD }).asks.planCard(CARD, never)).toBe('go')
    expect(await rig({ pressed: NOT_NOW }).asks.planCard(CARD, never)).toBe('not-now')
    expect(await rig({ pressed: 7 }).asks.planCard(CARD, never)).toBe('not-now')
  })

  it('answers each of the three presses of the card that ends Plan mode, and Escape or anything else as the way out', async () => {
    const planning = { ...CARD, mode: 'plan' as const }
    expect(await rig({ pressed: GO_AHEAD }).asks.planCard(planning, never)).toBe('go')
    expect(await rig({ pressed: GO_AHEAD_EDITS }).asks.planCard(planning, never)).toBe('go-edits')
    expect(await rig({ pressed: NOT_NOW }).asks.planCard(planning, never)).toBe('not-now')
    expect(await rig({ pressed: 9 }).asks.planCard(planning, never)).toBe('not-now')
  })

  it('draws the three buttons on the card that ends Plan mode', async () => {
    const { asks, log } = rig()
    await asks.planCard({ ...CARD, mode: 'plan' }, never)
    expect(log.asked[0]).toMatchObject({ spec: { buttons: ['Keep planning', 'Go ahead, ask each change', 'Go ahead, edit automatically'], cancelId: NOT_NOW } })
  })

  it('takes the third number for no yes on any other card, where no such button was drawn', async () => {
    for (const card of [CARD, { ...CARD, mode: 'edits' as const }, { ...CARD, mode: 'plan' as const, changed: true }]) {
      expect(await rig({ pressed: GO_AHEAD_EDITS }).asks.planCard(card, never)).toBe('not-now')
    }
  })

  it('is asked on the tab in front, under the card the browser drew', async () => {
    const { asks, log } = rig()
    await asks.planCard(CARD, never)
    expect(log.asked).toHaveLength(1)
    expect(log.asked[0]).toMatchObject({ spec: { buttons: ['Not now', 'Go ahead'] }, target: { tabId: 'tab-1' } })
  })

  it('is no yes with no window or no tab to draw in, and asks nothing', async () => {
    for (const window of [undefined, windowWith(null), windowWith('tab-1', true)]) {
      const { asks, log } = rig({ window })
      expect(await asks.planCard(CARD, never)).toBe('not-now')
      expect(log.asked).toEqual([])
    }
  })

  it('is closed, whatever was pressed, when the call is over', async () => {
    const abort = new AbortController()
    abort.abort()
    expect(await rig().asks.planCard(CARD, abort.signal)).toBe('closed')
  })
})

describe('the confirmation of a call in the window the person uses', () => {
  it('is a yes only for Allow, and the sheet closes at once', async () => {
    const yes = rig({ answer: 'confirm' })
    expect(await yes.asks.confirm(SPEC, never)).toBe('confirm')
    expect(yes.log.finished).toBe(1)
    expect(yes.log.opened[0]).toMatchObject({ tabId: 'tab-1' })
  })

  it('is a no for Reject and for every other end of the sheet that is not the end of the call', async () => {
    expect(await rig({ answer: 'reject' }).asks.confirm(SPEC, never)).toBe('reject')
    expect(await rig({ answer: 'cancelled' }).asks.confirm(SPEC, never)).toBe('reject')
  })

  it('is a no, and nothing is opened, with no window or no tab to draw in', async () => {
    for (const window of [undefined, windowWith(null), windowWith('tab-1', true)]) {
      const { asks, log } = rig({ window })
      expect(await asks.confirm(SPEC, never)).toBe('reject')
      expect(log.opened).toEqual([])
    }
  })

  it('is closed, never a yes, when the call is over before or while the person answers', async () => {
    const before = new AbortController()
    before.abort()
    expect(await rig().asks.confirm(SPEC, before.signal)).toBe('closed')
    const during = new AbortController()
    const asks = createShellAgentAsks({
      focused: () => windowWith('tab-1'),
      ask: async () => ({ response: 0, checkboxChecked: false }),
      open: () => ({ answer: Promise.resolve().then(() => { during.abort(); return 'confirm' as const }), failed: async () => {}, finish: () => {} })
    })
    expect(await asks.confirm(SPEC, during.signal)).toBe('closed')
  })
})
