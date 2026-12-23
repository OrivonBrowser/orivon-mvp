import { describe, expect, it, vi } from 'vitest'
import { FOOT_PX, LABEL_PX, MIN_BODY_PX, PANEL_SHEET_HEIGHT, PANEL_SHEET_MAX_HEIGHT, PANEL_SHEET_WIDTH, SETUP_TOP_PX, SIDE_PX, STRIP_PX, bandsOf } from '../panel-layout.js'
import { createPanelPlacement } from '../panel-placement.js'
import type { ConfirmPanelSource, OpenedPanel, PanelBox, PanelOpening } from '../panel-seam.js'
import { SPEC } from './confirm-support.js'

const BODY = { kind: 'integration' as const, origin: 'https://ledger.example', path: '/panel.html' }
const SPEC_WITH_PANEL = { ...SPEC, body: BODY, operationId: 'op-9' }
const SHEET: PanelBox = { x: 100, y: 40, width: PANEL_SHEET_WIDTH, height: PANEL_SHEET_HEIGHT }
const SLOT = (top: number) => ({ x: SIDE_PX, y: top + LABEL_PX, width: PANEL_SHEET_WIDTH - 2 * SIDE_PX, height: PANEL_SHEET_HEIGHT - top - LABEL_PX - FOOT_PX - 8 })

function setup (options: { source?: ConfirmPanelSource | null, room?: boolean } = {}) {
  // How tall the window lets the sheet be now; null is no room for the least height.
  const room = { height: options.room === false ? null : PANEL_SHEET_HEIGHT as number | null }
  const resized = vi.fn()
  const sheet = { bounds: SHEET as PanelBox, zoom: 1 }
  const opened: Array<{ opening: PanelOpening, panel: OpenedPanel & { closed: number, moves: Array<PanelBox | null>, lifted: number } }> = []
  const gate = { open: Promise.resolve() as Promise<void> }
  const source: ConfirmPanelSource = options.source === undefined
    ? {
        resolve: () => ({
          name: 'Ledger',
          open: async (opening) => {
            await gate.open
            const panel = {
              closed: 0, lifted: 0, moves: [] as Array<PanelBox | null>,
              reposition: () => { const rect = opening.placement(); panel.moves.push(rect); return rect !== null },
              restack: () => { panel.lifted += 1 },
              close: () => { panel.closed += 1 }
            }
            opened.push({ opening, panel })
            return panel
          }
        })
      }
    : options.source as ConfirmPanelSource
  const rearm = vi.fn()
  const reject = vi.fn()
  const leave = vi.fn()
  const gone = vi.fn()
  const chooseDevice = vi.fn(async (_id: string, _spec: unknown): Promise<string | null> => '0')
  const camera = vi.fn()
  const placement = createPanelPlacement({
    parent: {} as never,
    viewBounds: () => sheet,
    sheetHeight: () => room.height,
    resized,
    rearm,
    leave,
    reject,
    gone,
    chooseDevice,
    camera,
    source: () => options.source === null ? null : source
  })
  return { placement, sheet, opened, rearm, reject, leave, gone, gate, room, chooseDevice, camera, resized }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

describe('the body the sheet draws', () => {
  it('is the shell\'s own for a spec that asks for it, and for an integration body no source can resolve', () => {
    const { placement } = setup()
    expect(placement.begin('a', SPEC)).toEqual({ body: { kind: 'shell' } })
    const none = setup({ source: { resolve: () => null } })
    expect(none.placement.begin('a', SPEC_WITH_PANEL)).toEqual({ body: { kind: 'shell' } })
    expect(setup({ source: null }).placement.begin('a', SPEC_WITH_PANEL)).toEqual({ body: { kind: 'shell' } })
  })

  it('is the shell\'s own when the window has no room for the sheet at its least height', () => {
    expect(setup({ room: false }).placement.begin('a', SPEC_WITH_PANEL)).toEqual({ body: { kind: 'shell' }, noRoom: true })
  })

  it('is the integration\'s with the name over it and the bands main computed', () => {
    const { placement } = setup()
    expect(placement.begin('a', SPEC_WITH_PANEL)).toEqual({ body: BODY, panel: { name: 'Ledger', ...bandsOf(SPEC_WITH_PANEL) } })
  })

  it('is as tall as the window lets the sheet be, with the band of the facts the same, so only the panel takes the extra room', () => {
    const least = setup()
    const tall = setup()
    tall.room.height = PANEL_SHEET_MAX_HEIGHT
    const first = least.placement.begin('a', SPEC_WITH_PANEL).panel
    const second = tall.placement.begin('a', SPEC_WITH_PANEL).panel
    expect(first?.height).toBe(PANEL_SHEET_HEIGHT)
    expect(second?.height).toBe(PANEL_SHEET_MAX_HEIGHT)
    expect(second).toEqual({ ...first, height: PANEL_SHEET_MAX_HEIGHT })
    tall.room.height = 700
    expect(tall.placement.begin('b', SPEC_WITH_PANEL).panel?.height).toBe(700)
  })
})

describe('the panel in the sheet', () => {
  it('opens when the page reports its box, told the operation and nothing of who asks', async () => {
    const { placement, opened } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    const top = bandsOf(SPEC_WITH_PANEL).top
    expect(placement.frame({ type: 'frame', id: 'a', rect: SLOT(top) }, 'a')).toBe(true)
    await settle()
    expect(opened).toHaveLength(1)
    expect(opened[0]?.opening.context).toEqual({ code: SPEC.code, facts: SPEC.facts, operationId: 'op-9' })
    expect(JSON.stringify(opened[0]?.opening.context)).not.toMatch(/bisq|Attila|asker|origin/)
    expect(opened[0]?.panel.moves.at(-1)).not.toBeNull()
  })

  it('is told the sheet\'s own id as the operation when the spec names none', async () => {
    const { placement, opened } = setup()
    const { operationId: _named, ...unnamed } = SPEC_WITH_PANEL
    placement.begin('abc', unnamed)
    placement.frame({ type: 'frame', id: 'abc', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'abc')
    await settle()
    expect(opened[0]?.opening.context?.operationId).toBe('abc')
  })

  it('tells a setup\'s panel it has no operation, and gives it the one-line band of a title', async () => {
    const { placement, opened } = setup()
    const spec = { ...SPEC_WITH_PANEL, setup: true as const }
    expect(placement.begin('s', spec).panel?.top).toBe(SETUP_TOP_PX)
    placement.frame({ type: 'frame', id: 's', rect: SLOT(SETUP_TOP_PX) }, 's')
    await settle()
    expect(opened).toHaveLength(1)
    expect(opened[0]?.opening.context).toBeNull()
  })

  it('opens once, then follows the box as it is reported again and as the sheet moves', async () => {
    const { placement, opened, sheet } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    const rect = SLOT(bandsOf(SPEC_WITH_PANEL).top)
    placement.frame({ type: 'frame', id: 'a', rect }, 'a')
    await settle()
    const first = opened[0]?.panel.moves.at(-1)
    placement.frame({ type: 'frame', id: 'a', rect }, 'a')
    sheet.bounds = { ...SHEET, x: 160, y: 10 }
    placement.moved()
    expect(opened).toHaveLength(1)
    const after = opened[0]?.panel.moves.at(-1)
    expect(after?.x).toBe((first?.x ?? 0) + 60)
    expect(after?.y).toBe((first?.y ?? 0) - 30)
  })

  it('hides the panel while the sheet is short of the height main computed, and shows it when it is back', async () => {
    const { placement, opened, sheet } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    sheet.bounds = { ...SHEET, height: 480 }
    placement.moved()
    expect(opened[0]?.panel.moves.at(-1)).toBeNull()
    sheet.bounds = SHEET
    placement.moved()
    expect(opened[0]?.panel.moves.at(-1)).not.toBeNull()
  })

  it('restarts the guard when the rectangle changes, a key is typed in the panel or a height is asked for, but not when nothing changed', async () => {
    const { placement, opened, rearm, sheet } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    const placed = rearm.mock.calls.length
    expect(placed).toBeGreaterThan(0)
    placement.moved()
    expect(rearm.mock.calls.length).toBe(placed)
    sheet.bounds = { ...SHEET, x: 120 }
    placement.moved()
    expect(rearm.mock.calls.length).toBe(placed + 1)
    opened[0]?.opening.hooks.key()
    opened[0]?.opening.hooks.height(300)
    expect(rearm.mock.calls.length).toBe(placed + 3)
  })

  it('lifts the panel with the sheet and passes a rejection on, once it is the shown one', async () => {
    const { placement, opened, reject } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    placement.restacked()
    expect(opened[0]?.panel.lifted).toBe(1)
    opened[0]?.opening.hooks.reject('no')
    expect(reject).toHaveBeenCalledWith('a')
  })

  it('gives the keyboard back to the sheet when the person leaves the panel, and not once the sheet is over', async () => {
    const { placement, opened, leave } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    opened[0]?.opening.hooks.leave()
    expect(leave).toHaveBeenCalledTimes(1)
    placement.end()
    opened[0]?.opening.hooks.leave()
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it('passes the panel\'s question about a USB device to the sheet under the id of the confirmation it is in, and to nobody once that sheet is over', async () => {
    const { placement, opened, chooseDevice } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    const spec = { name: 'Ledger', items: [{ id: '0', title: 'Nano X', sub: 'USB 2c97:4011' }] }
    expect(await opened[0]?.opening.hooks.chooseDevice(spec)).toBe('0')
    expect(chooseDevice).toHaveBeenCalledWith('a', spec)
    placement.end()
    chooseDevice.mockClear()
    expect(await opened[0]?.opening.hooks.chooseDevice(spec)).toBeNull()
    expect(chooseDevice).not.toHaveBeenCalled()
  })

  it('grows the sheet while a question about a device stands above the panel, so the panel keeps room, and puts it back once it is answered', async () => {
    const { placement, opened, chooseDevice, resized } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    opened[0]?.opening.hooks.height(135)
    const own = bandsOf(SPEC_WITH_PANEL, PANEL_SHEET_HEIGHT, 135)
    let answer = (_port: string | null): void => {}
    chooseDevice.mockImplementationOnce(async () => await new Promise<string | null>((resolve) => { answer = resolve }))
    const asked = opened[0]?.opening.hooks.chooseDevice({} as never)
    expect(resized.mock.lastCall?.[1]).toEqual({ ...own, height: own.height + STRIP_PX })
    answer('0')
    expect(await asked).toBe('0')
    expect(resized.mock.lastCall?.[1]).toEqual(own)
  })

  it('passes the panel\'s camera going on and off to the sheet under the id of the confirmation it is in, and to nobody once that sheet is over', async () => {
    const { placement, opened, camera } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    opened[0]?.opening.hooks.camera(true)
    opened[0]?.opening.hooks.camera(false)
    expect(camera.mock.calls).toEqual([['a', true], ['a', false]])
    placement.end()
    camera.mockClear()
    opened[0]?.opening.hooks.camera(true)
    expect(camera).not.toHaveBeenCalled()
  })

  it('ends with the sheet, and a panel that finishes opening after it ended is closed at once', async () => {
    const early = setup()
    early.placement.begin('a', SPEC_WITH_PANEL)
    early.placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    early.placement.end()
    expect(early.opened[0]?.panel.closed).toBe(1)
    early.opened[0]?.opening.hooks.reject('late')
    early.opened[0]?.opening.hooks.key()
    expect(early.reject).not.toHaveBeenCalled()

    const late = setup()
    let release: () => void = () => {}
    late.gate.open = new Promise<void>((resolve) => { release = resolve })
    late.placement.begin('a', SPEC_WITH_PANEL)
    late.placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    late.placement.end()
    release()
    await settle()
    expect(late.opened[0]?.panel.closed).toBe(1)
  })

  it('opens for the confirmation shown and no other, and from a report of the right shape only', async () => {
    const { placement, opened } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    const rect = SLOT(bandsOf(SPEC_WITH_PANEL).top)
    expect(placement.frame({ type: 'frame', id: 'b', rect }, 'b')).toBe(true)
    expect(placement.frame({ type: 'frame', id: 'a', rect }, 'b')).toBe(true)
    expect(placement.frame({ type: 'frame', id: 'a', rect }, null)).toBe(true)
    expect(placement.frame({ type: 'press', id: 'a' }, 'a')).toBe(false)
    expect(placement.frame({ type: 'press', id: 'a', rect }, 'a')).toBe(false)
    expect(placement.frame({ type: 'frame', id: 'a', rect: { ...rect, extra: 1 } }, 'a')).toBe(false)
    expect(placement.frame({ type: 'frame', id: 'a', rect: { ...rect, width: -4 } }, 'a')).toBe(false)
    expect(placement.frame({ type: 'frame', id: 'a', rect: { ...rect, height: Number.NaN } }, 'a')).toBe(false)
    expect(placement.frame({ type: 'frame', id: 'a', rect, more: true }, 'a')).toBe(false)
    await settle()
    expect(opened).toHaveLength(0)
  })

  it('draws nothing of the panel after a failed opening, and asks again only for the next show', async () => {
    const failing = vi.fn(async () => { throw new Error('no host') })
    const { placement } = setup({ source: { resolve: () => ({ name: 'Ledger', open: failing }) } })
    placement.begin('a', SPEC_WITH_PANEL)
    const rect = SLOT(bandsOf(SPEC_WITH_PANEL).top)
    placement.frame({ type: 'frame', id: 'a', rect }, 'a')
    await settle()
    placement.frame({ type: 'frame', id: 'a', rect }, 'a')
    await settle()
    expect(failing).toHaveBeenCalledTimes(1)
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect }, 'a')
    await settle()
    expect(failing).toHaveBeenCalledTimes(2)
  })
})

describe('a window resized while the sheet is open', () => {
  /** The sheet as the host leaves it after the window gave it `height`, and the panel's box at the foot of what the page then laid out. */
  const resizeTo = (run: ReturnType<typeof setup>, height: number): void => {
    run.room.height = height
    run.sheet.bounds = { ...SHEET, height }
  }
  const shownAt = async (height: number) => {
    const run = setup()
    run.room.height = height
    run.sheet.bounds = { ...SHEET, height }
    run.placement.begin('a', SPEC_WITH_PANEL)
    const top = bandsOf(SPEC_WITH_PANEL).top
    const slot = { ...SLOT(top), height: height - top - LABEL_PX - FOOT_PX - 8 }
    run.placement.frame({ type: 'frame', id: 'a', rect: slot }, 'a')
    await settle()
    return { run, top }
  }

  it('lays the sheet out again to the new height, tells the page once, and puts the panel where the page then reports its box', async () => {
    const { run, top } = await shownAt(PANEL_SHEET_HEIGHT)
    const { placement, opened, resized } = run
    const small = opened[0]?.panel.moves.at(-1) as PanelBox
    resizeTo(run, PANEL_SHEET_MAX_HEIGHT)
    placement.moved()
    expect(resized.mock.calls).toEqual([['a', bandsOf(SPEC_WITH_PANEL, PANEL_SHEET_MAX_HEIGHT)]])
    placement.moved()
    expect(resized).toHaveBeenCalledTimes(1)
    // The page lays its bands out to the height it was told and reports the box it now has.
    const slot = { ...SLOT(top), height: PANEL_SHEET_MAX_HEIGHT - top - LABEL_PX - FOOT_PX - 8 }
    placement.frame({ type: 'frame', id: 'a', rect: slot }, 'a')
    const tall = opened[0]?.panel.moves.at(-1) as PanelBox
    expect(tall.y).toBe(small.y)
    expect(tall.height - small.height).toBe(PANEL_SHEET_MAX_HEIGHT - PANEL_SHEET_HEIGHT)
    expect(tall.y + tall.height).toBeLessThanOrEqual(SHEET.y + PANEL_SHEET_MAX_HEIGHT - FOOT_PX)
  })

  it('does the same when the window shrinks but keeps room for the least height, and the panel never lies over the foot meanwhile', async () => {
    const { run } = await shownAt(PANEL_SHEET_MAX_HEIGHT)
    const { placement, opened, resized, gone } = run
    resizeTo(run, 700)
    placement.moved()
    expect(resized.mock.calls).toEqual([['a', bandsOf(SPEC_WITH_PANEL, 700)]])
    const rect = opened[0]?.panel.moves.at(-1) as PanelBox
    expect(rect.y + rect.height).toBeLessThanOrEqual(SHEET.y + 700 - FOOT_PX)
    expect(gone).not.toHaveBeenCalled()
  })

  it('keeps the panel hidden until the sheet is the height main computed, then follows the box the page reports', async () => {
    const { run, top } = await shownAt(PANEL_SHEET_HEIGHT)
    const { placement, opened } = run
    // The window grew; the host has not yet grown the view to what the page will report.
    run.room.height = PANEL_SHEET_MAX_HEIGHT
    placement.moved()
    expect(opened[0]?.panel.moves.at(-1)).toBeNull()
    run.sheet.bounds = { ...SHEET, height: PANEL_SHEET_MAX_HEIGHT }
    placement.frame({ type: 'frame', id: 'a', rect: { ...SLOT(top), height: PANEL_SHEET_MAX_HEIGHT - top - LABEL_PX - FOOT_PX - 8 } }, 'a')
    expect(opened[0]?.panel.moves.at(-1)).not.toBeNull()
  })

  it('tells nothing of a height that did not change, of a sheet that has ended, or of one the window has no room for', async () => {
    const { run } = await shownAt(PANEL_SHEET_HEIGHT)
    run.placement.moved()
    expect(run.resized).not.toHaveBeenCalled()
    run.room.height = null
    run.placement.moved()
    expect(run.resized).not.toHaveBeenCalled()
    const ended = await shownAt(PANEL_SHEET_HEIGHT)
    ended.run.placement.end()
    ended.run.room.height = PANEL_SHEET_MAX_HEIGHT
    ended.run.placement.moved()
    expect(ended.run.resized).not.toHaveBeenCalled()
  })

  it('starts the guard over when the panel\'s rectangle changes with the height', async () => {
    const { run, top } = await shownAt(PANEL_SHEET_HEIGHT)
    run.rearm.mockClear()
    resizeTo(run, PANEL_SHEET_MAX_HEIGHT)
    run.placement.moved()
    run.placement.frame({ type: 'frame', id: 'a', rect: { ...SLOT(top), height: PANEL_SHEET_MAX_HEIGHT - top - LABEL_PX - FOOT_PX - 8 } }, 'a')
    expect(run.rearm).toHaveBeenCalled()
  })
})

describe('a panel that is not there', () => {
  it('is replaced by the shell\'s body when the window shrinks until the sheet has no room for its least height', async () => {
    const { placement, opened, gone, room } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    placement.moved()
    expect(gone).not.toHaveBeenCalled()
    room.height = null
    placement.moved()
    expect(gone).toHaveBeenCalledTimes(1)
    expect(gone).toHaveBeenCalledWith(true)
    expect(opened[0]?.panel.closed).toBe(1)
  })

  it('tells the sheet to draw the shell\'s body when the opening is refused, and not again for that show', async () => {
    const failing = vi.fn(async () => { throw new Error('no host') })
    const { placement, gone } = setup({ source: { resolve: () => ({ name: 'Ledger', open: failing }) } })
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    expect(gone).toHaveBeenCalledTimes(1)
    expect(gone).toHaveBeenCalledWith(false)
  })

  it('tells the sheet the same when the panel\'s renderer dies, but not when the sheet ended first', async () => {
    const { placement, opened, gone } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    opened[0]?.opening.onGone()
    expect(gone).toHaveBeenCalledTimes(1)
    const ended = setup()
    ended.placement.begin('a', SPEC_WITH_PANEL)
    ended.placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    ended.placement.end()
    ended.opened[0]?.opening.onGone()
    expect(ended.gone).not.toHaveBeenCalled()
  })

  it('logs the reason a panel gave for rejecting with the operation, so a report of one can be read', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { placement, opened } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    opened[0]?.opening.hooks.reject('Rejected on the device.')
    expect(info).toHaveBeenCalledWith(expect.stringContaining('op-9: Rejected on the device.'))
    info.mockRestore()
  })
})

describe('a series sheet that names the Account\'s panel', () => {
  const step = (number: number) => ({ number, facts: { headline: `Send ${String(number)} ETH`, rows: [{ label: 'To', value: '0x22..22' }], chips: [] }, risk: 'medium' as const, score: 'not rated' as const, checks: [], gas: '21,000' })
  const STEPS = [step(1), step(2), step(3)]
  const PLAIN = { kind: 'series' as const, title: 'Open a position', steps: STEPS }
  const SERIES = { ...PLAIN, panel: { origin: BODY.origin, path: BODY.path } }
  const SPEC_WITH_SERIES = { ...SPEC, body: SERIES, operationId: 'op-9' }

  it('keeps the steps and lays the panel under them, with the name over it and the bands main computed', () => {
    const { placement } = setup()
    expect(placement.begin('a', SPEC_WITH_SERIES)).toEqual({ body: SERIES, panel: { name: 'Ledger', ...bandsOf(SPEC_WITH_SERIES) } })
  })

  it('asks the source for the panel the series names, and for nothing when it names none', () => {
    const resolve = vi.fn((_ref: { readonly origin: string, readonly path: string }): null => null)
    const { placement } = setup({ source: { resolve } })
    placement.begin('a', { ...SPEC, body: PLAIN })
    expect(resolve).not.toHaveBeenCalled()
    placement.begin('a', SPEC_WITH_SERIES)
    expect(resolve).toHaveBeenCalledWith({ origin: BODY.origin, path: BODY.path })
  })

  it('is drawn exactly as a series always was when it names no panel, however the window is', () => {
    const { placement, room } = setup()
    expect(placement.begin('a', { ...SPEC, body: PLAIN })).toEqual({ body: PLAIN })
    room.height = null
    expect(placement.begin('a', { ...SPEC, body: PLAIN })).toEqual({ body: PLAIN })
  })

  it('keeps the steps and drops the name of a panel no source can resolve, so the sheet is the one it always was', () => {
    for (const run of [setup({ source: { resolve: () => null } }), setup({ source: null })]) {
      const planned = run.placement.begin('a', SPEC_WITH_SERIES)
      expect(planned).toEqual({ body: PLAIN })
      expect(planned.body).not.toHaveProperty('panel')
    }
  })

  it('keeps the steps and says there is no room when the window cannot hold the sheet at its least height', () => {
    const planned = setup({ room: false }).placement.begin('a', SPEC_WITH_SERIES)
    expect(planned).toEqual({ body: PLAIN, noRoom: true })
    expect(planned.body).not.toHaveProperty('panel')
  })

  it('opens the panel when the page reports its box, told the operation and the totals, and nothing of who asks', async () => {
    const { placement, opened } = setup()
    placement.begin('a', SPEC_WITH_SERIES)
    expect(placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_SERIES).top) }, 'a')).toBe(true)
    await settle()
    expect(opened).toHaveLength(1)
    expect(opened[0]?.opening.context).toEqual({ code: SPEC.code, facts: SPEC.facts, operationId: 'op-9' })
    expect(JSON.stringify(opened[0]?.opening.context)).not.toMatch(/Open a position|asker|origin/)
    expect(opened[0]?.panel.moves.at(-1)).not.toBeNull()
  })

  it('leaves the panel the least a panel may have under the steps, at every height, and gives the steps the room a taller sheet has before it', () => {
    const least = bandsOf(SPEC_WITH_SERIES)
    const most = bandsOf(SPEC_WITH_SERIES, PANEL_SHEET_MAX_HEIGHT)
    expect(least.height - least.top - least.label - least.foot).toBeGreaterThanOrEqual(MIN_BODY_PX)
    expect(most.height - most.top - most.label - most.foot).toBeGreaterThanOrEqual(MIN_BODY_PX)
    expect(most.top).toBeGreaterThanOrEqual(least.top)
    expect(most.height).toBe(PANEL_SHEET_MAX_HEIGHT)
  })

  it('follows the sheet as the window moves and is laid out again to a new height, as any panel is', async () => {
    const { placement, opened, sheet, room, resized } = setup()
    placement.begin('a', SPEC_WITH_SERIES)
    const top = bandsOf(SPEC_WITH_SERIES).top
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(top) }, 'a')
    await settle()
    const first = opened[0]?.panel.moves.at(-1) as PanelBox
    sheet.bounds = { ...SHEET, x: 160, y: 10 }
    placement.moved()
    expect((opened[0]?.panel.moves.at(-1) as PanelBox).x).toBe(first.x + 60)
    room.height = PANEL_SHEET_MAX_HEIGHT
    sheet.bounds = { ...SHEET, height: PANEL_SHEET_MAX_HEIGHT }
    placement.moved()
    expect(resized.mock.calls).toEqual([['a', bandsOf(SPEC_WITH_SERIES, PANEL_SHEET_MAX_HEIGHT)]])
  })

  it('passes the panel\'s rejection, its key, its camera and its question about a USB device on under the id of the sheet, and to nobody once it is over', async () => {
    const { placement, opened, reject, rearm, camera, chooseDevice } = setup()
    placement.begin('a', SPEC_WITH_SERIES)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_SERIES).top) }, 'a')
    await settle()
    const placed = rearm.mock.calls.length
    opened[0]?.opening.hooks.key()
    expect(rearm.mock.calls.length).toBe(placed + 1)
    opened[0]?.opening.hooks.camera(true)
    expect(camera).toHaveBeenCalledWith('a', true)
    const asked = { name: 'Ledger', items: [{ id: '0', title: 'Nano X', sub: 'USB 2c97:4011' }] }
    expect(await opened[0]?.opening.hooks.chooseDevice(asked)).toBe('0')
    expect(chooseDevice).toHaveBeenCalledWith('a', asked)
    opened[0]?.opening.hooks.reject('no')
    expect(reject).toHaveBeenCalledWith('a')
    placement.end()
    expect(opened[0]?.panel.closed).toBe(1)
    reject.mockClear()
    opened[0]?.opening.hooks.reject('late')
    expect(reject).not.toHaveBeenCalled()
  })

  it('tells the sheet to draw the steps without a panel when the panel goes: the opening is refused, its renderer dies, or the window shrinks', async () => {
    const failing = vi.fn(async () => { throw new Error('no host') })
    const refused = setup({ source: { resolve: () => ({ name: 'Ledger', open: failing }) } })
    refused.placement.begin('a', SPEC_WITH_SERIES)
    refused.placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_SERIES).top) }, 'a')
    await settle()
    expect(refused.gone).toHaveBeenCalledWith(false)

    const died = setup()
    died.placement.begin('a', SPEC_WITH_SERIES)
    died.placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_SERIES).top) }, 'a')
    await settle()
    died.opened[0]?.opening.onGone()
    expect(died.gone).toHaveBeenCalledWith(false)

    const shrunk = setup()
    shrunk.placement.begin('a', SPEC_WITH_SERIES)
    shrunk.placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_SERIES).top) }, 'a')
    await settle()
    shrunk.room.height = null
    shrunk.placement.moved()
    expect(shrunk.gone).toHaveBeenCalledWith(true)
    expect(shrunk.opened[0]?.panel.closed).toBe(1)
  })
})

describe('the height the panel wants', () => {
  it('is laid out as the sheet\'s bands: the page is told the new top and height once, the guard starts over, and the panel is not moved until the page reports the box it now has', async () => {
    const { placement, opened, resized, rearm } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    const moves = opened[0]?.panel.moves.length ?? 0
    const armed = rearm.mock.calls.length
    opened[0]?.opening.hooks.height(90)
    expect(resized.mock.calls).toEqual([['a', bandsOf(SPEC_WITH_PANEL, PANEL_SHEET_HEIGHT, 90)]])
    expect(resized.mock.calls[0]?.[1].height).toBeLessThan(PANEL_SHEET_HEIGHT)
    expect(rearm.mock.calls.length).toBe(armed + 1)
    expect(opened[0]?.panel.moves.length).toBe(moves)
    // The same height again changes no band, and still restarts the guard.
    opened[0]?.opening.hooks.height(90)
    expect(resized).toHaveBeenCalledTimes(1)
    expect(rearm.mock.calls.length).toBe(armed + 2)
  })

  it('restarts the guard for a height the page asked for, and for one the browser measured only when it moved the sheet', async () => {
    const { placement, opened, rearm } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    const armed = rearm.mock.calls.length
    // A page that fills its window measures as tall as the room: nothing moves.
    opened[0]?.opening.hooks.height(5000, true)
    expect(rearm.mock.calls.length).toBe(armed)
    opened[0]?.opening.hooks.height(90, true)
    expect(rearm.mock.calls.length).toBe(armed + 1)
    opened[0]?.opening.hooks.height(90, true)
    expect(rearm.mock.calls.length).toBe(armed + 1)
    opened[0]?.opening.hooks.height(90)
    expect(rearm.mock.calls.length).toBe(armed + 2)
  })

  it('puts the panel at the height it wants once the sheet is that height and the page reports the box it laid out', async () => {
    const { placement, opened, sheet } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    opened[0]?.opening.hooks.height(90)
    const bands = bandsOf(SPEC_WITH_PANEL, PANEL_SHEET_HEIGHT, 90)
    // Still the old height under the panel: hidden until the host has grown the view.
    placement.moved()
    expect(opened[0]?.panel.moves.at(-1)).toBeNull()
    sheet.bounds = { ...SHEET, height: bands.height }
    const slot = { x: SIDE_PX, y: bands.top + LABEL_PX, width: PANEL_SHEET_WIDTH - 2 * SIDE_PX, height: bands.height - bands.top - LABEL_PX - FOOT_PX - 8 }
    placement.frame({ type: 'frame', id: 'a', rect: slot }, 'a')
    const rect = opened[0]?.panel.moves.at(-1) as PanelBox
    expect(rect.height).toBe(90)
    expect(rect.y + rect.height).toBeLessThanOrEqual(sheet.bounds.y + bands.height - FOOT_PX)
  })

  it('is divided by the sheet\'s zoom, since the panel\'s own pixels are the window\'s and the sheet\'s are zoomed', async () => {
    const { placement, opened, sheet, resized } = setup()
    sheet.zoom = 1.25
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    opened[0]?.opening.hooks.height(100)
    expect(resized.mock.calls[0]?.[1]).toEqual(bandsOf(SPEC_WITH_PANEL, PANEL_SHEET_HEIGHT, 80))
  })

  it('is not heard once the sheet is over, and is kept when the window changes', async () => {
    const { placement, opened, resized, room } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    opened[0]?.opening.hooks.height(90)
    room.height = PANEL_SHEET_MAX_HEIGHT
    placement.moved()
    expect(resized.mock.calls.at(-1)?.[1]).toEqual(bandsOf(SPEC_WITH_PANEL, PANEL_SHEET_MAX_HEIGHT, 90))
    placement.end()
    resized.mockClear()
    opened[0]?.opening.hooks.height(300)
    expect(resized).not.toHaveBeenCalled()
  })
})
