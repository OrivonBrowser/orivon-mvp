import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OverlayHandler, OverlayWindow } from '../../../overlays/overlay-types.js'
import { MAX_WAITING, slotClosed, tabSlotEvents } from '../../../overlays/tab-slots.js'
import { promptAnchorReport } from '../../actions/prompt-anchor.js'
import type { ShellWindow } from '../../window-registry.js'
import { markWidgetPage } from '../../../newtab/widget-pages.js'
import { noteChildHost } from '../../../children/built-hosts.js'
import { createAskQuestion } from '../ask-question.js'
import { createQuestionPanel, QUESTION_OVERLAY, QUESTION_SHEET_OVERLAY } from '../question-overlay.js'
import { GUARD_MS, type QuestionChange, type QuestionResult, type QuestionSpec } from '../question-spec.js'

const CONSENT: QuestionSpec = { kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, guarded: [0] }
const NOTICE: QuestionSpec = { kind: 'notice', message: 'Refused', buttons: ['OK'], cancelId: 0 }
const PILL = { x: 120, y: 40, width: 600, height: 32 }

class FakeContents extends EventEmitter {
  destroyed = false
  isDestroyed (): boolean { return this.destroyed }
}

interface Shown { overlay: string, anchor: unknown, view: Record<string, unknown> | undefined }

/** A window whose overlay host shows and closes through the real question handlers, as the host does. */
function rig (options: { active?: string, kiosk?: boolean, chromeVisible?: boolean, reported?: boolean } = {}) {
  let active = options.active ?? 't1'
  const shown: Shown[] = []
  const closes: string[] = []
  const handlers = new Map<string, OverlayHandler>()
  const sent: unknown[] = []
  const openTabs = new Set(['t1', 'other'])
  let windowGone = false
  const tabs = { getState: () => ({ activeTabId: active, tabs: [...openTabs].map((id) => ({ id })) }), exitHtmlFullscreen: vi.fn() }
  const chrome = { getVisible: () => chromeVisible }
  let chromeVisible = options.chromeVisible ?? true
  const window = {
    window: { isDestroyed: () => windowGone },
    tabs,
    chrome,
    overlays: {
      show: (overlay: string, anchor?: unknown, payload?: unknown) => {
        const handler = handlers.get(overlay)
        shown.push({ overlay, anchor, view: handler?.show?.(payload) as Record<string, unknown> | undefined })
      },
      close: (overlay?: string) => {
        if (overlay === undefined) return
        closes.push(overlay)
        handlers.get(overlay)?.closed?.('request')
      }
    }
  } as unknown as ShellWindow
  for (const name of [QUESTION_OVERLAY, QUESTION_SHEET_OVERLAY]) {
    const handler: OverlayHandler = createQuestionPanel(name)({
      window,
      close: () => { closes.push(name); handler.closed?.('request') },
      send: (event: unknown) => { sent.push(event) }
    } as unknown as OverlayWindow)
    handlers.set(name, handler)
  }
  if (options.reported !== false) promptAnchorReport(PILL, { window } as never)
  const contents = new FakeContents()
  const native = vi.fn(async (): Promise<QuestionResult> => ({ response: 0, checkboxChecked: false }))
  const registry = {
    findTab: (c: unknown) => c === contents ? { window, tabId: 't1' } : null,
    focused: () => window,
    liveTabsOn: (origin: string) => origin === 'https://app.example' && openTabs.has('t1') ? [contents as never] : []
  }
  const ask = createAskQuestion({ windows: registry, kiosk: options.kiosk === true, native })
  const idShown = (): string => shown.at(-1)?.view?.['id'] as string
  const press = (button: number, id = idShown(), extra: Record<string, unknown> = {}): void => { handlers.get(shown.at(-1)?.overlay ?? '')?.request({ id, button, ...extra }) }
  const drawn = (id = idShown()): void => { handlers.get(shown.at(-1)?.overlay ?? '')?.request({ type: 'drawn', id }) }
  const link = (id = idShown()): void => { handlers.get(shown.at(-1)?.overlay ?? '')?.request({ type: 'link', id }) }
  return {
    window, contents, ask, shown, closes, native, tabs, press, idShown, drawn, link, sent,
    activate: (id: string) => { active = id },
    closeTab: (id: string) => { openTabs.delete(id) },
    closeWindow: () => { windowGone = true },
    setChromeVisible: (visible: boolean) => { chromeVisible = visible },
    report: () => { promptAnchorReport(PILL, { window } as never) }
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a question raised by an app\'s child host', () => {
  const host = (origin: string): FakeContents => { const c = new FakeContents(); noteChildHost(c, origin); return c }

  it('is drawn in a tab of its own site, not in the tab in front', async () => {
    const r = rig({ active: 'other' })
    void r.ask({ contents: host('https://app.example') }, NOTICE)
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown).toHaveLength(0)
    r.activate('t1')
    tabSlotEvents.tabActivated(r.window, 't1')
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown).toHaveLength(1)
  })

  it('is cancelled when its site has no tab', async () => {
    const r = rig()
    expect(await r.ask({ contents: host('https://gone.example') }, CONSENT)).toMatchObject({ response: CONSENT.cancelId })
    expect(r.shown).toHaveLength(0)
    expect(r.native).not.toHaveBeenCalled()
  })
})

describe('askQuestion', () => {
  it('shows the question in the tab it came from, anchored across the toolbar line, and resolves with the button', async () => {
    const r = rig()
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown).toHaveLength(1)
    expect(r.shown[0]).toMatchObject({ overlay: QUESTION_OVERLAY, anchor: { x: PILL.x, y: PILL.y, width: PILL.width, height: PILL.height - 14 } })
    expect(r.shown[0]?.view).toMatchObject({ kind: 'consent', message: 'Allow?', guarded: [0] })
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS)
    r.press(0)
    expect(await answer).toEqual({ clicked: true, response: 0, checkboxChecked: false })
  })

  it('draws a link only when the asker says what it does, and does that when the link is pressed', async () => {
    const r = rig()
    const linked = vi.fn()
    const spec: QuestionSpec = { ...CONSENT, link: 'Open a preview' }
    const withLink = r.ask({ contents: r.contents }, spec, { onLink: linked })
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown[0]?.view).toMatchObject({ link: 'Open a preview' })
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS)
    r.link()
    expect(linked).toHaveBeenCalledTimes(1)
    r.press(0)
    expect(await withLink).toEqual({ clicked: true, response: 0, checkboxChecked: false })
    const without = r.ask({ contents: r.contents }, spec)
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown[1]?.view).not.toHaveProperty('link')
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS)
    r.press(0)
    await without
  })

  it('ignores the accepting button inside the guard, and resolves a cancel with the cancel index', async () => {
    const r = rig()
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(0)
    r.press(0)
    expect(r.closes).toEqual([])
    slotClosed(r.window, QUESTION_OVERLAY, 'escape')
    expect(await answer).toEqual({ response: 1, checkboxChecked: false })
  })

  it('shows nothing until the chrome has reported the address pill, then shows it', async () => {
    const r = rig({ reported: false })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(200)
    expect(r.shown).toHaveLength(0)
    r.report()
    await vi.advanceTimersByTimeAsync(100)
    expect(r.shown).toHaveLength(1)
    slotClosed(r.window, QUESTION_OVERLAY, 'escape')
    await answer
  })

  it('asks a page holding the screen to let go, and waits for the toolbar to come back', async () => {
    const r = rig({ chromeVisible: false })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(100)
    expect(r.tabs.exitHtmlFullscreen).toHaveBeenCalledWith('t1')
    expect(r.shown).toHaveLength(0)
    r.setChromeVisible(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(r.shown).toHaveLength(1)
    slotClosed(r.window, QUESTION_OVERLAY, 'escape')
    await answer
  })

  it('tells the caller once the panel has drawn, and not when the question ends before that', async () => {
    const shown = rig()
    const onShown = vi.fn()
    const answer = shown.ask({ contents: shown.contents }, CONSENT, { onShown })
    await vi.advanceTimersByTimeAsync(0)
    expect(onShown).not.toHaveBeenCalled()
    shown.drawn()
    expect(onShown).toHaveBeenCalledTimes(1)
    slotClosed(shown.window, QUESTION_OVERLAY, 'escape')
    await answer

    const cold = rig()
    const beforeDraw = vi.fn()
    const coldAnswer = cold.ask({ contents: cold.contents }, CONSENT, { onShown: beforeDraw })
    await vi.advanceTimersByTimeAsync(0)
    slotClosed(cold.window, QUESTION_OVERLAY, 'escape')
    cold.drawn()
    await coldAnswer
    expect(beforeDraw).not.toHaveBeenCalled()

    const never = rig({ chromeVisible: false })
    const unshown = vi.fn()
    const gaveUp = never.ask({ contents: never.contents }, CONSENT, { onShown: unshown })
    await vi.advanceTimersByTimeAsync(6000)
    await gaveUp
    expect(unshown).not.toHaveBeenCalled()

    const gone = rig({ chromeVisible: false })
    const closed = vi.fn()
    const tabClosed = gone.ask({ contents: gone.contents }, CONSENT, { onShown: closed })
    await vi.advanceTimersByTimeAsync(100)
    gone.closeTab('t1')
    tabSlotEvents.tabClosed(gone.window, 't1')
    await vi.advanceTimersByTimeAsync(100)
    await tabClosed
    expect(closed).not.toHaveBeenCalled()
  })

  it('lets a question from a tab behind wait for its tab while another tab holds the screen, instead of refusing it', async () => {
    const r = rig({ chromeVisible: false, active: 'other' })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(6000)
    expect(r.tabs.exitHtmlFullscreen).not.toHaveBeenCalled()
    let settled = false
    void answer.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
  })

  it('gives up as a cancel when the toolbar never comes into view', async () => {
    const r = rig({ chromeVisible: false })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(6000)
    expect(await answer).toEqual({ response: 1, checkboxChecked: false })
    expect(r.shown).toHaveLength(0)
  })

  it('does not wait for the toolbar to show a notice', async () => {
    const r = rig({ chromeVisible: false, reported: false })
    const answer = r.ask({ contents: r.contents }, NOTICE)
    expect(r.shown).toHaveLength(1)
    expect(r.tabs.exitHtmlFullscreen).not.toHaveBeenCalled()
    slotClosed(r.window, QUESTION_OVERLAY, 'escape')
    await answer
  })

  it('draws a kiosk question as a centred sheet at once, since there is no toolbar to cross', async () => {
    const r = rig({ kiosk: true, chromeVisible: false, reported: false })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    expect(r.shown.map((s) => s.overlay)).toEqual([QUESTION_SHEET_OVERLAY])
    slotClosed(r.window, QUESTION_SHEET_OVERLAY, 'escape')
    await answer
  })

  it('resolves a cancel when the tab closes', async () => {
    const r = rig()
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(0)
    tabSlotEvents.tabClosed(r.window, 't1')
    expect(await answer).toEqual({ response: 1, checkboxChecked: false })
  })

  it('resolves a cancel when the tab closes while the question waits for the toolbar, and never shows it', async () => {
    const r = rig({ chromeVisible: false })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(100)
    r.closeTab('t1')
    tabSlotEvents.tabClosed(r.window, 't1')
    await vi.advanceTimersByTimeAsync(100)
    expect(await answer).toEqual({ response: 1, checkboxChecked: false })
    r.setChromeVisible(true)
    await vi.advanceTimersByTimeAsync(200)
    expect(r.shown).toHaveLength(0)
  })

  it('resolves a cancel when the window closes while the question waits for the toolbar, and never shows it', async () => {
    const r = rig({ chromeVisible: false })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(100)
    r.closeWindow()
    await vi.advanceTimersByTimeAsync(100)
    expect(await answer).toEqual({ response: 1, checkboxChecked: false })
    r.setChromeVisible(true)
    await vi.advanceTimersByTimeAsync(200)
    expect(r.shown).toHaveLength(0)
  })

  it('resolves a cancel, shows nothing, when the tab is gone by the time the toolbar is in view', async () => {
    const r = rig({ reported: false })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(60)
    r.closeTab('t1')
    r.report()
    await vi.advanceTimersByTimeAsync(100)
    expect(await answer).toEqual({ response: 1, checkboxChecked: false })
    expect(r.shown).toHaveLength(0)
  })

  it('resolves a cancel when aborted, shown or still waiting, and never shows an aborted one', async () => {
    const shownRig = rig()
    const controller = new AbortController()
    const shownAnswer = shownRig.ask({ contents: shownRig.contents }, CONSENT, { signal: controller.signal })
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    expect(await shownAnswer).toEqual({ response: 1, checkboxChecked: false })
    expect(shownRig.closes).toEqual([QUESTION_OVERLAY])

    const waiting = rig({ chromeVisible: false })
    const second = new AbortController()
    const waitingAnswer = waiting.ask({ contents: waiting.contents }, CONSENT, { signal: second.signal })
    await vi.advanceTimersByTimeAsync(100)
    second.abort()
    expect(await waitingAnswer).toEqual({ response: 1, checkboxChecked: false })
    waiting.setChromeVisible(true)
    await vi.advanceTimersByTimeAsync(200)
    expect(waiting.shown).toHaveLength(0)

    const already = rig()
    const done = new AbortController()
    done.abort()
    expect(await already.ask({ contents: already.contents }, CONSENT, { signal: done.signal })).toEqual({ response: 1, checkboxChecked: false })
    expect(already.shown).toHaveLength(0)
  })

  it('ends when the tab loads another page, only if asked to', async () => {
    const r = rig()
    const ends = r.ask({ contents: r.contents }, CONSENT, { endOnNavigation: true })
    await vi.advanceTimersByTimeAsync(0)
    r.contents.emit('did-navigate')
    expect(await ends).toEqual({ response: 1, checkboxChecked: false })
    expect(r.contents.listenerCount('did-navigate')).toBe(0)

    const stays = rig()
    let settled = false
    void stays.ask({ contents: stays.contents }, CONSENT).then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(0)
    stays.contents.emit('did-navigate')
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
  })

  it('ends when an error page takes the page\'s place, not when a load fails that leaves it there', async () => {
    const r = rig()
    const page = Object.assign(r.contents, { getURL: () => 'https://gone.example/' })
    let settled = false
    const ends = r.ask({ contents: page }, CONSENT, { endOnNavigation: true })
    void ends.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(0)
    page.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://elsewhere.example/', true)
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    page.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://gone.example/', true)
    expect(await ends).toEqual({ response: 1, checkboxChecked: false })
    expect(page.listenerCount('did-fail-provisional-load')).toBe(0)
  })

  it('ends when the contents it was asked about are destroyed, as a typed address that needs a new session does, with no navigation event', async () => {
    const r = rig()
    const ends = r.ask({ contents: r.contents }, CONSENT, { endOnNavigation: true })
    await vi.advanceTimersByTimeAsync(0)
    r.contents.emit('destroyed')
    expect(await ends).toEqual({ response: 1, checkboxChecked: false })
    expect(r.closes).toContain(QUESTION_OVERLAY)
    expect(r.contents.listenerCount('destroyed')).toBe(0)
  })

  it('makes a question for a background tab wait for its tab', async () => {
    const r = rig({ active: 'other' })
    const answer = r.ask({ contents: r.contents }, CONSENT)
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown).toHaveLength(0)
    r.activate('t1')
    tabSlotEvents.tabActivated(r.window, 't1')
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown).toHaveLength(1)
    slotClosed(r.window, QUESTION_OVERLAY, 'escape')
    await answer
  })

  it('cancels the ones past the queue limit', async () => {
    const r = rig()
    const answers = Array.from({ length: MAX_WAITING + 2 }, () => r.ask({ contents: r.contents }, CONSENT))
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown).toHaveLength(1)
    expect(await Promise.race([answers[MAX_WAITING + 1], Promise.resolve('waiting')])).toEqual({ response: 1, checkboxChecked: false })
  })

  it('takes a window and a tab id for a question the shell asks itself', async () => {
    const r = rig()
    const answer = r.ask({ window: r.window, tabId: 't1' }, NOTICE)
    expect(r.shown).toHaveLength(1)
    r.press(0)
    expect(await answer).toEqual({ clicked: true, response: 0, checkboxChecked: false })
    expect(r.native).not.toHaveBeenCalled()
  })

  it('sends a question with no contents to the tab in front in the focused window, never the native box', async () => {
    const r = rig()
    const answer = r.ask({}, NOTICE)
    expect(r.shown).toHaveLength(1)
    r.press(0)
    await answer
    expect(r.native).not.toHaveBeenCalled()
  })

  it('sends contents that are no tab (a popup, a side panel) to the focused window too', async () => {
    const r = rig()
    const answer = r.ask({ contents: new FakeContents() }, NOTICE)
    expect(r.shown).toHaveLength(1)
    r.press(0)
    await answer
    expect(r.native).not.toHaveBeenCalled()
  })

  it('answers a cancel for a widget\'s page, which is no tab of its own, and draws nothing over the tab in front', async () => {
    const r = rig()
    const widget = new FakeContents()
    markWidgetPage(widget)
    expect(await r.ask({ contents: widget }, CONSENT)).toEqual({ response: 1, checkboxChecked: false })
    expect(r.shown).toHaveLength(0)
    expect(r.native).not.toHaveBeenCalled()
  })

  it('cancels a question about contents that are already gone', async () => {
    const r = rig()
    r.contents.destroyed = true
    expect(await r.ask({ contents: r.contents }, CONSENT)).toEqual({ response: 1, checkboxChecked: false })
    expect(r.shown).toHaveLength(0)
  })

  it('falls back to the native box only when no shell window exists', async () => {
    const native = vi.fn(async (): Promise<QuestionResult> => ({ response: 0, checkboxChecked: true }))
    const ask = createAskQuestion({ windows: { findTab: () => null, focused: () => undefined, liveTabsOn: () => [] }, kiosk: false, native })
    expect(await ask({}, NOTICE)).toEqual({ response: 0, checkboxChecked: true })
    expect(native).toHaveBeenCalledTimes(1)
  })

  it('never answers a page dialog natively: with no window to draw in it is a cancel, whatever each kind cancels with', async () => {
    const native = vi.fn(async (): Promise<QuestionResult> => ({ response: 0, checkboxChecked: true }))
    const ask = createAskQuestion({ windows: { findTab: () => null, focused: () => undefined, liveTabsOn: () => [] }, kiosk: false, native })
    for (const kind of ['page-alert', 'page-confirm', 'page-prompt'] as const) {
      const spec = { kind, message: 'Hello', origin: 'https://a.example', buttons: ['OK', 'Cancel'], cancelId: 1 }
      expect(await ask({}, spec)).toEqual({ response: 1, checkboxChecked: false })
    }
    expect(native).not.toHaveBeenCalled()
  })

  it('holds the guard in main: the accept button of a shown question does nothing early, whatever the page sends', async () => {
    const r = rig()
    let settled = false
    void r.ask({ contents: r.contents }, CONSENT).then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(GUARD_MS * 4)
    r.press(0)
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS - 1)
    r.press(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
  })
})

describe('an asker that follows its question', () => {
  const PICK: QuestionSpec = { ...CONSENT, optionsLabel: 'Answered by', options: [{ id: 'main', message: 'Main account', selected: true }] }
  const WITH_LATE: QuestionChange = { detail: undefined, facts: undefined, optionsLabel: 'Answered by', options: [{ id: 'main', message: 'Main account', selected: true }, { id: 'late', message: 'Savings' }], checkboxLabel: undefined }
  const SWITCH = 'Use a separate address for this site'
  type Apply = (change: QuestionChange) => boolean

  /** Asks `PICK` with an asker that is handed the way to change it, and hands that to the test. */
  function following (r: ReturnType<typeof rig>) {
    const taken: { apply?: Apply, stopped: number } = { stopped: 0 }
    const answer = r.ask({ contents: r.contents }, PICK, { follow: (apply) => { taken.apply = apply; return () => { taken.stopped += 1 } } })
    return { taken, answer }
  }

  it('hands the asker the way to change the open question, and draws what changed again with the guard started over', async () => {
    const r = rig()
    const { taken, answer } = following(r)
    await vi.advanceTimersByTimeAsync(0)
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS * 4)
    expect(taken.apply?.(WITH_LATE)).toBe(true)
    const redrawn = r.sent.at(-1) as { type: string, view: { options: Array<{ id: string }> } }
    expect(redrawn.type).toBe('redraw')
    expect(redrawn.view.options.map((option) => option.id)).toEqual(['main', 'late'])
    r.press(0)
    await vi.advanceTimersByTimeAsync(GUARD_MS * 4)
    r.press(0)
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS)
    r.press(0)
    expect(await answer).toEqual({ clicked: true, response: 0, checkboxChecked: false, option: 'main' })
    expect(taken.stopped).toBe(1)
  })

  it('draws the switch a change adds and answers with the person\'s tick on it; a later change that names none leaves it, and so does one that words it otherwise', async () => {
    const r = rig()
    const { taken, answer } = following(r)
    await vi.advanceTimersByTimeAsync(0)
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS * 4)
    expect(r.shown[0]?.view?.['checkboxLabel']).toBeUndefined()
    expect(taken.apply?.({ ...WITH_LATE, checkboxLabel: SWITCH })).toBe(true)
    const redrawn = (): { view: { checkboxLabel?: string } } => r.sent.filter((event) => (event as { type?: string }).type === 'redraw').at(-1) as { view: { checkboxLabel?: string } }
    expect(redrawn().view.checkboxLabel).toBe(SWITCH)
    expect(taken.apply?.(WITH_LATE)).toBe(true)
    expect(redrawn().view.checkboxLabel, 'a switch the person may have ticked is never taken away').toBe(SWITCH)
    expect(taken.apply?.({ ...WITH_LATE, checkboxLabel: 'Another words' })).toBe(true)
    expect(redrawn().view.checkboxLabel).toBe(SWITCH)
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS)
    r.press(0, r.idShown(), { checkbox: true })
    expect(await answer).toEqual({ clicked: true, response: 0, checkboxChecked: true, option: 'main' })
  })

  it('draws a change that came in while the question waited for its tab as part of the question', async () => {
    const r = rig({ active: 'other' })
    const { taken, answer } = following(r)
    await vi.advanceTimersByTimeAsync(0)
    expect(r.shown).toHaveLength(0)
    expect(taken.apply?.(WITH_LATE)).toBe(true)
    r.activate('t1')
    tabSlotEvents.tabActivated(r.window, 't1')
    await vi.advanceTimersByTimeAsync(0)
    expect((r.shown[0]?.view?.['options'] as Array<{ id: string }>).map((option) => option.id)).toEqual(['main', 'late'])
    slotClosed(r.window, QUESTION_OVERLAY, 'escape')
    await answer
  })

  it('takes no change once the question was answered, so an answer given before it stands, and stops following', async () => {
    const r = rig()
    const { taken, answer } = following(r)
    await vi.advanceTimersByTimeAsync(0)
    r.drawn()
    await vi.advanceTimersByTimeAsync(GUARD_MS)
    r.press(1)
    expect(await answer).toMatchObject({ clicked: true, response: 1, option: 'main' })
    expect(taken.apply?.(WITH_LATE)).toBe(false)
    expect(taken.stopped).toBe(1)
  })

  it('takes no change once the question ended unanswered, and stops following', async () => {
    const r = rig()
    const controller = new AbortController()
    const taken: { apply?: (change: QuestionChange) => boolean, stopped: number } = { stopped: 0 }
    const answer = r.ask({ contents: r.contents }, PICK, { signal: controller.signal, follow: (apply) => { taken.apply = apply; return () => { taken.stopped += 1 } } })
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    expect(await answer).toEqual({ response: 1, checkboxChecked: false })
    expect(taken.apply?.(WITH_LATE)).toBe(false)
    expect(taken.stopped).toBe(1)
  })
})
