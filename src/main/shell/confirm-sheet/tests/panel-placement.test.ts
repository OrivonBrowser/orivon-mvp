import { describe, expect, it, vi } from 'vitest'
import { FOOT_PX, LABEL_PX, PANEL_SHEET_HEIGHT, PANEL_SHEET_WIDTH, SETUP_TOP_PX, SIDE_PX, bandsOf } from '../panel-layout.js'
import { createPanelPlacement } from '../panel-placement.js'
import type { ConfirmPanelSource, OpenedPanel, PanelBox, PanelOpening } from '../panel-seam.js'
import { SPEC } from './confirm-support.js'

const BODY = { kind: 'integration' as const, origin: 'https://ledger.example', path: '/panel.html' }
const SPEC_WITH_PANEL = { ...SPEC, body: BODY, operationId: 'op-9' }
const SHEET: PanelBox = { x: 100, y: 40, width: PANEL_SHEET_WIDTH, height: PANEL_SHEET_HEIGHT }
const SLOT = (top: number) => ({ x: SIDE_PX, y: top + LABEL_PX, width: PANEL_SHEET_WIDTH - 2 * SIDE_PX, height: PANEL_SHEET_HEIGHT - top - LABEL_PX - FOOT_PX - 8 })

function setup (options: { source?: ConfirmPanelSource | null, room?: boolean } = {}) {
  const room = { has: options.room ?? true }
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
    roomFor: () => room.has,
    rearm,
    leave,
    reject,
    gone,
    chooseDevice,
    camera,
    source: () => options.source === null ? null : source
  })
  return { placement, sheet, opened, rearm, reject, leave, gone, gate, room, chooseDevice, camera }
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

  it('is the shell\'s own when the window has no room for the sheet at its full height', () => {
    expect(setup({ room: false }).placement.begin('a', SPEC_WITH_PANEL)).toEqual({ body: { kind: 'shell' }, noRoom: true })
  })

  it('is the integration\'s with the name over it and the bands main computed', () => {
    const { placement } = setup()
    expect(placement.begin('a', SPEC_WITH_PANEL)).toEqual({ body: BODY, panel: { name: 'Ledger', ...bandsOf(SPEC_WITH_PANEL) } })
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

  it('hides the panel while the sheet is short of its full height, and shows it when it is back', async () => {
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

describe('a panel that is not there', () => {
  it('is replaced by the shell\'s body when the window shrinks until the sheet has no room for its full height', async () => {
    const { placement, opened, gone, room } = setup()
    placement.begin('a', SPEC_WITH_PANEL)
    placement.frame({ type: 'frame', id: 'a', rect: SLOT(bandsOf(SPEC_WITH_PANEL).top) }, 'a')
    await settle()
    placement.moved()
    expect(gone).not.toHaveBeenCalled()
    room.has = false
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
