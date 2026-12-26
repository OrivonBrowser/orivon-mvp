import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import { awaitSheetAnswer, setupSheetOverlay } from '../setup-sheet-overlay.js'
import { sheetProblem, sheetView } from '../setup-text.js'

const slotClosed = vi.hoisted(() => vi.fn())
vi.mock('../../overlays/tab-slots.js', () => ({ slotClosed }))

function rig (kiosk = false): { handler: ReturnType<typeof setupSheetOverlay.attach>, window: unknown, openInternal: ReturnType<typeof vi.fn> } {
  const openInternal = vi.fn()
  const window = { tabs: { openInternal } }
  return { handler: setupSheetOverlay.attach({ window, services: { kiosk }, close: vi.fn() } as unknown as OverlayWindow), window, openInternal }
}

const BLOCKED_SHEET = { kind: 'blocked', name: 'L', differing: ['/a.js'], differingCount: 1, rootMatches: true } as const
const FAILED_SHEET = { kind: 'download-failed', name: 'L', reason: 'r' } as const
const BLOCKED = sheetView(BLOCKED_SHEET, 'ipfs://x/', 'tok-b')
const FAILED = sheetView(FAILED_SHEET, 'ipfs://x/', 'tok-f')
const NOTE = '0123456789abcdef'

afterEach(() => { setProblemNoter(() => undefined) })

describe('the app-setup sheet overlay', () => {
  it('is a centred sheet that takes focus and only a tab switch closes', () => {
    expect(setupSheetOverlay).toMatchObject({ name: 'app-setup-sheet', placement: { kind: 'area', at: 'center' }, focus: 'take', layer: 'bar', keep: 'fresh', closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false } })
  })

  it('shows the view main built, and nothing for a payload that is not one', () => {
    const { handler } = rig()
    expect(handler.show?.(BLOCKED)).toEqual({ ...BLOCKED, canReport: false })
    for (const payload of [undefined, null, 'x', {}, { ...BLOCKED, kind: 'other' }, { ...BLOCKED, files: [1] }, { ...BLOCKED, canRetry: 'yes' }]) {
      expect(handler.show?.(payload), JSON.stringify(payload)).toBeUndefined()
    }
  })

  it('answers the question the sheet was shown for, with exactly a token and one fixed word', () => {
    const { handler } = rig()
    const got = vi.fn()
    awaitSheetAnswer('tok-f', got)
    handler.show?.(FAILED)
    handler.request({ type: 'retry', token: 'tok-f' })
    expect(got).toHaveBeenCalledWith('retry')
  })

  it('ignores a command with another token, an unknown word, extra fields, or Try again on a sheet that offers none', () => {
    const { handler } = rig()
    const got = vi.fn()
    awaitSheetAnswer('tok-b', got)
    handler.show?.(BLOCKED)
    for (const command of [undefined, 'retry', { type: 'retry' }, { type: 'retry', token: 'tok-b' }, { type: 'leave', token: 'other' }, { type: 'leave', token: 'tok-b', extra: 1 }, { type: 'run', token: 'tok-b' }]) {
      expect(handler.request(command), JSON.stringify(command)).toBeUndefined()
    }
    expect(got).not.toHaveBeenCalled()
    handler.request({ type: 'leave', token: 'tok-b' })
    expect(got).toHaveBeenCalledWith('leave')
  })

  it('takes no command before it is shown, and tells the slot when it closes', () => {
    const { handler, window } = rig()
    const got = vi.fn()
    awaitSheetAnswer('tok-f', got)
    handler.request({ type: 'leave', token: 'tok-f' })
    expect(got).not.toHaveBeenCalled()
    handler.closed?.('tab-switch')
    expect(slotClosed).toHaveBeenCalledWith(window, 'app-setup-sheet', 'tab-switch')
  })
})

describe('reporting the failure a sheet shows', () => {
  function noted (): NewProblem[] {
    const seen: NewProblem[] = []
    setProblemNoter((problem) => { seen.push(problem); return NOTE })
    return seen
  }

  it('notes the failure as the sheet is shown, offers the report, and keeps the note out of what the page is sent', () => {
    const seen = noted()
    const { handler } = rig()
    const view = handler.show?.({ ...BLOCKED, problem: sheetProblem(BLOCKED_SHEET, 'https://abc.example') })
    expect(view).toEqual({ ...BLOCKED, canReport: true })
    expect(seen).toEqual([sheetProblem(BLOCKED_SHEET, 'https://abc.example')])
  })

  it('offers no report when nothing was noted: diagnostics is not running, or the payload names no failure', () => {
    const { handler } = rig()
    expect(handler.show?.({ ...FAILED, problem: sheetProblem(FAILED_SHEET, 'https://abc.example') })).toMatchObject({ canReport: false })
    noted()
    expect(handler.show?.(FAILED)).toMatchObject({ canReport: false })
  })

  it('opens the report form at the note it made, for the token of the sheet on screen', () => {
    noted()
    const { handler, openInternal } = rig()
    handler.show?.({ ...FAILED, problem: sheetProblem(FAILED_SHEET, 'https://abc.example') })
    handler.request({ type: 'report', token: 'tok-f' })
    expect(openInternal).toHaveBeenCalledExactlyOnceWith('report', `/problem/${NOTE}`)
  })

  it('does not answer the question when it reports: Try again stays on offer', () => {
    noted()
    const { handler } = rig()
    const got = vi.fn()
    awaitSheetAnswer('tok-f', got)
    handler.show?.({ ...FAILED, problem: sheetProblem(FAILED_SHEET, 'https://abc.example') })
    handler.request({ type: 'report', token: 'tok-f' })
    expect(got).not.toHaveBeenCalled()
  })

  it('opens nothing for a report asked with another token, an id of its own, extra fields, or before it is shown or once it is closed', () => {
    noted()
    const { handler, openInternal } = rig()
    handler.request({ type: 'report', token: 'tok-f' })
    handler.show?.({ ...FAILED, problem: sheetProblem(FAILED_SHEET, 'https://abc.example') })
    for (const command of [{ type: 'report', token: 'other' }, { type: 'report', token: 'tok-f', id: 'ffffffffffffffff' }, { type: 'report' }, { type: 'reports', token: 'tok-f' }]) handler.request(command)
    expect(openInternal).not.toHaveBeenCalled()
    handler.closed?.('tab-switch')
    handler.request({ type: 'report', token: 'tok-f' })
    expect(openInternal).not.toHaveBeenCalled()
  })

  it('opens nothing for a sheet that noted no failure', () => {
    const { handler, openInternal } = rig()
    handler.show?.(FAILED)
    handler.request({ type: 'report', token: 'tok-f' })
    expect(openInternal).not.toHaveBeenCalled()
  })

  it('notes a sheet\'s failure once, when the sheet comes back with its tab it keeps the same note', () => {
    const seen = noted()
    const { handler } = rig()
    const payload = { ...BLOCKED, problem: sheetProblem(BLOCKED_SHEET, 'https://abc.example') }
    handler.show?.(payload)
    handler.closed?.('tab-switch')
    expect(handler.show?.(payload)).toMatchObject({ canReport: true })
    expect(seen).toHaveLength(1)
  })
})

describe('the app-setup sheet in a kiosk', () => {
  it('offers no report, and opens no page of Orivon\'s own', () => {
    setProblemNoter(() => NOTE)
    const { handler, openInternal } = rig(true)
    expect(handler.show?.({ ...FAILED, problem: sheetProblem(FAILED_SHEET, 'https://abc.example') })).toMatchObject({ canReport: false })
    handler.request({ type: 'report', token: 'tok-f' })
    expect(openInternal).not.toHaveBeenCalled()
  })
})
