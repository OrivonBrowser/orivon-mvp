// The sheet's overlay with an Account's panel in its body: what it hands the page, who ends the panel, and the one answer the panel has.
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GUARD_MS } from '../../question/question-spec.js'
import { MIN_SECOND_PRESS_MS } from '../confirm-gate.js'
import { BODY_CHROME_PX, FOOT_PX, LABEL_PX, MIN_SIDE_PX, PANEL_SHEET_HEIGHT, PANEL_SHEET_MAX_HEIGHT, PANEL_SHEET_WIDTH, SETUP_TOP_PX, bandsOf } from '../panel-layout.js'
import { setConfirmPanelSource } from '../panel-seam.js'
import type { OpenedPanel, PanelBox, PanelOpening } from '../panel-seam.js'
import type { ConfirmSpec } from '../confirm-spec.js'
import { SPEC } from './confirm-support.js'

vi.mock('../../../overlays/tab-slots.js', () => ({ slotClosed: vi.fn() }))
vi.mock('../confirm-cover-overlay.js', () => ({ coverIsUp: () => true, CONFIRM_COVER_OVERLAY: 'confirm-cover' }))

const { createConfirmSheet, holdConfirmation, setConfirmationPhase } = await import('../confirm-sheet-overlay.js')

const clock = { at: 100_000 }
const WITH_PANEL = { ...SPEC, body: { kind: 'integration' as const, origin: 'https://ledger.example', path: '/panel.html' } }
const SETUP: ConfirmSpec = { ...WITH_PANEL, setup: true, facts: { headline: 'Ledger setup', rows: [], chips: [] }, asker: { kind: 'internal', label: 'Ledger' }, risk: 'low' }
const SHEET: PanelBox = { x: 200, y: 60, width: PANEL_SHEET_WIDTH, height: PANEL_SHEET_HEIGHT }
const REPORT = (id: string): unknown => ({ type: 'frame', id, rect: { x: 18, y: 300, width: 764, height: 150 } })

interface Opened { opening: PanelOpening, panel: OpenedPanel & { closed: number, lifted: number } }

/** The window's content height that leaves the sheet exactly `height` (the chrome and the host's margin are in it). */
const contentFor = (height: number): number => height + 104 + 16

function setup (room = true, spec: ConfirmSpec = WITH_PANEL) {
  const opened: Opened[] = []
  setConfirmPanelSource({
    resolve: () => ({
      name: 'Ledger',
      open: async (opening) => {
        const panel = { closed: 0, lifted: 0, reposition: () => opening.placement() !== null, restack: () => { panel.lifted += 1 }, close: () => { panel.closed += 1 } }
        opened.push({ opening, panel })
        return panel
      }
    })
  })
  const size = { content: room ? contentFor(PANEL_SHEET_HEIGHT) : 500 }
  const base = Object.assign(new EventEmitter(), { getContentSize: () => [1200, size.content] })
  const window = { window: base, chromeHeight: () => 104, overlays: { send: () => {} } }
  const closes: number[] = []
  const sent: Array<{ type?: string }> = []
  const answers: string[] = []
  const focused: number[] = []
  const handler = createConfirmSheet(() => clock.at)({
    window, services: {}, send: (message: { type?: string }) => { sent.push(message) }, close: () => { closes.push(clock.at) }, viewBounds: () => ({ bounds: SHEET, zoom: 1 }), focusView: () => { focused.push(clock.at) }
  } as never)
  const id = holdConfirmation(window as never, spec, (answer) => { answers.push(answer) })
  const view = handler.show?.({ id }) as { body: { kind: string }, panel?: { name: string } } | undefined
  return { handler, id, view, opened, closes, answers, focused, sent, size }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

beforeEach(() => { clock.at = 100_000 })
afterEach(() => { setConfirmPanelSource(null) })

describe('the sheet with an Account\'s panel in its body', () => {
  it('hands the page the frame of the panel, and opens the panel only once the page reports where its box is', async () => {
    const { handler, id, view, opened } = setup()
    expect(view?.body.kind).toBe('integration')
    expect(view?.panel?.name).toBe('Ledger')
    expect(opened).toEqual([])
    expect(handler.request(REPORT(id))).toBeUndefined()
    await settle()
    expect(opened).toHaveLength(1)
    expect(opened[0]?.opening.context).toEqual({ code: WITH_PANEL.code, facts: WITH_PANEL.facts, operationId: id })
  })

  it('draws the shell\'s own body, and opens nothing, when the window has no room for the least sheet', async () => {
    const { handler, id, view, opened } = setup(false)
    expect(view?.body.kind).toBe('shell')
    expect(view?.panel).toBeUndefined()
    handler.request(REPORT(id))
    await settle()
    expect(opened).toEqual([])
  })

  it('lifts the panel when the host puts the sheet back on top, and ends it when the sheet closes', async () => {
    const { handler, id, opened } = setup()
    handler.request(REPORT(id))
    await settle()
    handler.restacked?.()
    expect(opened[0]?.panel.lifted).toBe(1)
    handler.closed?.('request')
    expect(opened[0]?.panel.closed).toBe(1)
  })

  it('ends the panel when the window goes', async () => {
    const { handler, id, opened } = setup()
    handler.request(REPORT(id))
    await settle()
    handler.disposed?.()
    expect(opened[0]?.panel.closed).toBe(1)
  })

  it('answers a rejection from the panel and closes the sheet, and has no way to confirm', async () => {
    const { handler, id, opened, closes, answers } = setup()
    handler.request(REPORT(id))
    await settle()
    opened[0]?.opening.hooks.reject('no')
    expect(answers).toEqual(['reject'])
    expect(closes).toHaveLength(1)
    expect(Object.keys(opened[0]?.opening.hooks ?? {}).sort()).toEqual(['camera', 'chooseDevice', 'height', 'key', 'leave', 'reject'])
  })

  it('gives the keyboard to the sheet\'s own page when the person leaves the panel', async () => {
    const { handler, id, opened, focused } = setup()
    handler.request(REPORT(id))
    await settle()
    opened[0]?.opening.hooks.leave()
    expect(focused).toHaveLength(1)
  })

  it('restarts the guard when a key is typed in the panel or it asks for a height', async () => {
    const { handler, id, opened, answers } = setup()
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    for (const hook of ['key', 'height'] as const) {
      clock.at += GUARD_MS
      opened[0]?.opening.hooks[hook](60)
      handler.request({ type: 'press', id, button: 'reject' })
      expect(answers).toEqual([])
    }
    clock.at += GUARD_MS
    handler.request({ type: 'press', id, button: 'reject' })
    expect(answers).toEqual(['reject'])
  })
})

describe('the height of the sheet that carries a panel', () => {
  const heightOf = (view: unknown): number | undefined => (view as { panel?: { height: number } } | undefined)?.panel?.height

  it('is handed to the page as the window leaves it, from 600 up to 820, in a signature and in a setup', () => {
    for (const spec of [WITH_PANEL, SETUP]) {
      const least = setup(true, spec)
      expect(heightOf(least.view)).toBe(PANEL_SHEET_HEIGHT)
      for (const [height, expected] of [[700, 700], [PANEL_SHEET_MAX_HEIGHT, PANEL_SHEET_MAX_HEIGHT], [1200, PANEL_SHEET_MAX_HEIGHT]] as const) {
        const tall = setup(true, spec)
        tall.size.content = contentFor(height)
        const shown = tall.handler.show?.({ id: tall.id })
        expect(heightOf(shown)).toBe(expected)
      }
    }
  })

  it('is told to the page when a resize changes it while the sheet is open, once per change, and not for a window that only moved', async () => {
    const { handler, id, size, sent } = setup()
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    const told = (): Array<unknown> => sent.filter((message) => message.type === 'panel-bands')
    const top = bandsOf(WITH_PANEL, PANEL_SHEET_MAX_HEIGHT).top
    handler.moved?.()
    expect(told()).toEqual([])
    size.content = contentFor(PANEL_SHEET_MAX_HEIGHT)
    handler.moved?.()
    expect(told()).toEqual([{ type: 'panel-bands', id, top, height: PANEL_SHEET_MAX_HEIGHT }])
    handler.moved?.()
    expect(told()).toHaveLength(1)
    size.content = contentFor(700)
    handler.moved?.()
    expect(told()).toEqual([{ type: 'panel-bands', id, top, height: PANEL_SHEET_MAX_HEIGHT }, { type: 'panel-bands', id, top: bandsOf(WITH_PANEL, 700).top, height: 700 }])
  })

  it('is the height of what the panel draws when it never asks and its preload reports the page\'s own height, with the rows of the request where they were', async () => {
    const { handler, id, opened, sent, view, size } = setup()
    size.content = contentFor(700)
    const shown = handler.show?.({ id }) as { panel?: { top: number, height: number } } | undefined
    expect(shown?.panel?.height).toBe(700)
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    expect(view).toBeDefined()
    opened[0]?.opening.hooks.height(90)
    const [told] = sent.filter((message) => message.type === 'panel-bands') as Array<{ top: number, height: number }>
    expect(told?.top).toBe(shown?.panel?.top)
    expect(told?.height).toBe((shown?.panel?.top ?? 0) + LABEL_PX + 90 + BODY_CHROME_PX + FOOT_PX)
    expect(told?.height).toBeLessThan(700)
  })

  it('is the height a panel asks for, narrowed to the least a page can be and to the room the window leaves, and a request of the same height tells the page nothing again', async () => {
    const { handler, id, opened, sent, size } = setup()
    size.content = contentFor(700)
    handler.show?.({ id })
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    const heights = (): number[] => (sent.filter((message) => message.type === 'panel-bands') as Array<{ height: number }>).map((message) => message.height)
    const ask = (px: number): void => { opened[0]?.opening.hooks.height(px) }
    ask(0)
    ask(5)
    ask(20_000)
    const top = bandsOf(WITH_PANEL, 700).top
    expect(heights()).toEqual([top + LABEL_PX + MIN_SIDE_PX + BODY_CHROME_PX + FOOT_PX, 700])
    ask(20_000)
    expect(heights()).toHaveLength(2)
  })

  it('is as tall as the panel wants in a window of another height, from the window alone for the room', async () => {
    const { handler, id, opened, sent, size } = setup()
    handler.show?.({ id })
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    opened[0]?.opening.hooks.height(100)
    size.content = contentFor(PANEL_SHEET_MAX_HEIGHT)
    handler.moved?.()
    const last = (sent.filter((message) => message.type === 'panel-bands') as Array<{ height: number }>).at(-1)
    expect(last?.height).toBe(bandsOf(WITH_PANEL, PANEL_SHEET_MAX_HEIGHT, 100).height)
  })

  it('is the panel of a setup\'s all the room, whatever it reports', async () => {
    const { handler, id, opened, sent } = setup(true, SETUP)
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    opened[0]?.opening.hooks.height(90)
    expect(sent.some((message) => message.type === 'panel-bands')).toBe(false)
  })

  it('is the shell\'s body again, with nothing told of a height, when the window shrinks under the least', async () => {
    const { handler, id, size, sent } = setup()
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    size.content = 500
    handler.moved?.()
    expect(sent.some((message) => message.type === 'no-panel')).toBe(true)
    expect(sent.some((message) => message.type === 'panel-bands')).toBe(false)
  })

  it('is told of no sheet that is over', async () => {
    const { handler, id, size, sent } = setup()
    handler.request(REPORT(id))
    await settle()
    handler.closed?.('request')
    size.content = contentFor(PANEL_SHEET_MAX_HEIGHT)
    handler.moved?.()
    expect(sent.some((message) => message.type === 'panel-bands')).toBe(false)
  })
})

describe('the sheet with an Account\'s panel opened to set the Account up', () => {
  it('hands the page a setup with its title band, and the panel an operation of none', async () => {
    const { handler, id, view, opened } = setup(true, SETUP)
    expect(view).toMatchObject({ setup: true, body: { kind: 'integration' }, phase: 'ask', panel: { name: 'Ledger', top: SETUP_TOP_PX } })
    handler.request(REPORT(id))
    await settle()
    expect(opened[0]?.opening.context).toBeNull()
  })

  it('is ended by Close alone: Reject and Confirm answer nothing, and the panel\'s own rejection is ignored', async () => {
    const { handler, id, opened, closes, answers } = setup(true, SETUP)
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    clock.at += GUARD_MS * 4
    for (const button of ['reject', 'confirm']) handler.request({ type: 'press', id, button })
    opened[0]?.opening.hooks.reject('done')
    expect(answers).toEqual([])
    expect(closes).toEqual([])
    handler.request({ type: 'close', id })
    expect(closes).toHaveLength(1)
    expect(answers).toEqual([])
  })

  it('does not close for the Close of a sheet that is not on screen, and a signature\'s sheet still ignores Close until it has failed', async () => {
    const setupSheet = setup(true, SETUP)
    setupSheet.handler.request({ type: 'close', id: 'another' })
    expect(setupSheet.closes).toEqual([])
    const signature = setup()
    signature.handler.request({ type: 'close', id: signature.id })
    expect(signature.closes).toEqual([])
  })

  it('draws a page with no panel, and only Close, when the window has no room', async () => {
    const { view, opened } = setup(false, SETUP)
    expect(view).toMatchObject({ setup: true, body: { kind: 'shell' } })
    expect(view?.panel).toBeUndefined()
    expect(opened).toEqual([])
  })

  it('answers a USB question while it is on screen, as a signature\'s panel is', async () => {
    const { handler, id, opened, sent } = setup(true, SETUP)
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    void opened[0]?.opening.hooks.chooseDevice({ name: 'Ledger', items: [{ id: '0', title: 'Nano X', sub: 'USB' }] }) // orivon:floating-ok -- the test ends the sheet
    expect(sent.some((message) => message.type === 'strip')).toBe(true)
    handler.closed?.('request')
  })
})

describe('the camera a panel turns on', () => {
  it('is sent to the page under the id of the sheet on screen, on and off, in a signature and in a setup', async () => {
    for (const spec of [WITH_PANEL, SETUP]) {
      const { handler, id, opened, sent } = setup(true, spec)
      handler.request({ type: 'drawn', id })
      handler.request(REPORT(id))
      await settle()
      opened[0]?.opening.hooks.camera(true)
      opened[0]?.opening.hooks.camera(false)
      expect(sent.filter((message) => message.type === 'camera')).toEqual([{ type: 'camera', id, on: true }, { type: 'camera', id, on: false }])
      handler.closed?.('request')
    }
  })

  it('is not sent once the sheet is over, so a panel that ends late tells nobody', async () => {
    const { handler, id, opened, sent } = setup()
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    handler.closed?.('request')
    opened[0]?.opening.hooks.camera(true)
    expect(sent.some((message) => message.type === 'camera')).toBe(false)
  })
})

describe('the strip a panel asks for', () => {
  it('is not drawn once the sheet waits for the Account, and is answered null', async () => {
    const { handler, id, opened, sent } = setup()
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    setConfirmationPhase(id, 'waiting')
    expect(await opened[0]?.opening.hooks.chooseDevice({ name: 'Ledger', items: [{ id: '0', title: 'Nano X', sub: 'USB' }] })).toBeNull()
    expect(sent.some((message) => message.type === 'strip')).toBe(false)
  })

  it('ends unanswered when Confirm is pressed with it open', async () => {
    const { handler, id, opened, sent } = setup()
    handler.request({ type: 'drawn', id })
    handler.request(REPORT(id))
    await settle()
    const answer = opened[0]?.opening.hooks.chooseDevice({ name: 'Ledger', items: [{ id: '0', title: 'Nano X', sub: 'USB' }] })
    expect(sent.some((message) => message.type === 'strip')).toBe(true)
    clock.at += GUARD_MS
    handler.request({ type: 'press', id, button: 'confirm' })
    clock.at += MIN_SECOND_PRESS_MS
    handler.request({ type: 'press', id, button: 'confirm' })
    expect(await answer).toBeNull()
    expect(sent.some((message) => message.type === 'strip-end')).toBe(true)
  })
})
