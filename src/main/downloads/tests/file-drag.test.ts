import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createFromDataURL, addRepresentation } = vi.hoisted(() => {
  const addRepresentation = vi.fn()
  return { addRepresentation, createFromDataURL: vi.fn(() => ({ addRepresentation })) }
})
vi.mock('electron', () => ({ nativeImage: { createFromDataURL } }))

const { startFileDrag } = await import('../file-drag.js')
const { dragSourceOf } = await import('../drag-source.js')

const FILE = '/dl/report.pdf'
const source = (startDrag = vi.fn()) => ({ startDrag })

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('startFileDrag', () => {
  it('hands the system the file, with a picture for both pixel densities', () => {
    const from = source()
    expect(startFileDrag(FILE, from)).toBe(true)
    expect(from.startDrag).toHaveBeenCalledExactlyOnceWith({ file: FILE, icon: createFromDataURL.mock.results[0]?.value })
    expect(createFromDataURL).toHaveBeenCalledWith(expect.stringMatching(/^data:image\/png;base64,/))
    expect(addRepresentation).toHaveBeenCalledWith({ scaleFactor: 2, dataURL: expect.stringMatching(/^data:image\/png;base64,/) })
  })

  it('starts no second drag while the first is held, and starts the next one after it', () => {
    const inner: boolean[] = []
    const from = source(vi.fn(() => { if (inner.length === 0) inner.push(startFileDrag(FILE, from)) }))
    expect(startFileDrag(FILE, from)).toBe(true)
    expect(inner).toEqual([false])
    expect(from.startDrag).toHaveBeenCalledTimes(1)
    expect(startFileDrag(FILE, from)).toBe(true)
  })

  it('answers false when Electron refuses, and is ready for the next drag', () => {
    expect(startFileDrag(FILE, source(vi.fn(() => { throw new Error('no') })))).toBe(false)
    expect(startFileDrag(FILE, source())).toBe(true)
  })
})

describe('dragSourceOf', () => {
  const chrome = { webContents: source() }

  it('is the page in front, and the window\'s own chrome when there is none', () => {
    const page = source()
    expect(dragSourceOf({ tabs: { activeWebContents: () => page }, chrome } as never)).toBe(page)
    expect(dragSourceOf({ tabs: { activeWebContents: () => undefined }, chrome } as never)).toBe(chrome.webContents)
  })
})
