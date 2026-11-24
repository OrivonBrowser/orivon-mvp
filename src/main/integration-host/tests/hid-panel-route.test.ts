import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents, WebFrameMain } from 'electron'
import { placedPanelOf, placedPanelOfFrame, servePanel } from '../hid-panel-route.js'

const electron = vi.hoisted(() => ({ fromFrame: vi.fn() }))
vi.mock('electron', () => ({ webContents: { fromFrame: electron.fromFrame } }))

interface FakeContents { destroyed: boolean, mainFrame: unknown }
const contentsOf = (): FakeContents & WebContents => {
  const fake = { destroyed: false, mainFrame: {}, isDestroyed: () => fake.destroyed }
  return fake as unknown as FakeContents & WebContents
}

beforeEach(() => { electron.fromFrame.mockReset() })

describe('the placed panel of a request', () => {
  it('finds the panel that is placed, for its top frame', () => {
    const panel = contentsOf()
    const entry = { placed: () => true }
    servePanel(panel, entry)
    expect(placedPanelOf(panel, true)).toBe(entry)
  })

  it('finds nothing for a frame inside the panel, a panel that is not placed, a destroyed one, one that was never served or no contents at all', () => {
    const panel = contentsOf()
    let placed = true
    servePanel(panel, { placed: () => placed })
    expect(placedPanelOf(panel, false)).toBeUndefined()
    placed = false
    expect(placedPanelOf(panel, true)).toBeUndefined()
    placed = true
    panel.destroyed = true
    expect(placedPanelOf(panel, true)).toBeUndefined()
    expect(placedPanelOf(contentsOf(), true)).toBeUndefined()
    expect(placedPanelOf(null, true)).toBeUndefined()
    expect(placedPanelOf(undefined, true)).toBeUndefined()
  })

  it('stops serving when the returned function is called, and only for its own entry', () => {
    const panel = contentsOf()
    const first = { placed: () => true }
    const stop = servePanel(panel, first)
    const second = { placed: () => true }
    const stopSecond = servePanel(panel, second)
    stop()
    expect(placedPanelOf(panel, true)).toBe(second)
    stopSecond()
    expect(placedPanelOf(panel, true)).toBeUndefined()
  })
})

describe('the placed panel of a frame', () => {
  it('finds the panel whose top frame it is, and nothing for another frame, no frame, or a contents that is gone', () => {
    const panel = contentsOf()
    const entry = { placed: () => true }
    servePanel(panel, entry)
    const top = panel.mainFrame as WebFrameMain
    electron.fromFrame.mockReturnValue(panel)
    expect(placedPanelOfFrame(top)).toBe(entry)
    expect(placedPanelOfFrame({} as WebFrameMain)).toBeUndefined()
    expect(placedPanelOfFrame(null)).toBeUndefined()
    electron.fromFrame.mockReturnValue(undefined)
    expect(placedPanelOfFrame(top)).toBeUndefined()
    electron.fromFrame.mockReturnValue(panel)
    panel.destroyed = true
    expect(placedPanelOfFrame(top)).toBeUndefined()
  })
})
