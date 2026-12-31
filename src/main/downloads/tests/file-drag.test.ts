import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DownloadState } from '../download-types.js'
import { harness, item } from './service-harness.js'

const { createFromDataURL, addRepresentation } = vi.hoisted(() => {
  const addRepresentation = vi.fn()
  return { addRepresentation, createFromDataURL: vi.fn(() => ({ addRepresentation })) }
})
vi.mock('electron', () => ({ nativeImage: { createFromDataURL } }))

const { dragDownload, dragSourceOf } = await import('../file-drag.js')

const source = (startDrag = vi.fn()) => ({ startDrag })

/** A service holding one download that has got as far as `state`, with its file on the disk. */
function made (state: DownloadState = 'completed') {
  const { service, files, start } = harness()
  const download = item('report.pdf')
  const id = start(download)
  if (state !== 'progressing') download.finish(state === 'completed' ? 'completed' : 'cancelled')
  files.add('/dl/report.pdf')
  return { service, files, id }
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('dragDownload', () => {
  it('hands the system the file of the download, with a picture for both pixel densities', () => {
    const { service, id } = made()
    const from = source()
    expect(dragDownload(service, id, from)).toBe(true)
    expect(from.startDrag).toHaveBeenCalledExactlyOnceWith({ file: '/dl/report.pdf', icon: createFromDataURL.mock.results[0]?.value })
    expect(createFromDataURL).toHaveBeenCalledWith(expect.stringMatching(/^data:image\/png;base64,/))
    expect(addRepresentation).toHaveBeenCalledWith({ scaleFactor: 2, dataURL: expect.stringMatching(/^data:image\/png;base64,/) })
  })

  it('starts nothing for an id it does not know, a download still running or cancelled, and a file that is gone', () => {
    const from = source()
    expect(dragDownload(made().service, 'nope', from)).toBe(false)
    for (const state of ['progressing', 'cancelled'] as const) {
      const { service, id } = made(state)
      expect(dragDownload(service, id, from)).toBe(false)
    }
    const gone = made()
    gone.files.clear()
    expect(dragDownload(gone.service, gone.id, from)).toBe(false)
    expect(from.startDrag).not.toHaveBeenCalled()
  })

  it('starts no second drag while the first is held, and starts the next one after it', () => {
    const { service, id } = made()
    const inner: boolean[] = []
    const from = source(vi.fn(() => { if (inner.length === 0) inner.push(dragDownload(service, id, from)) }))
    expect(dragDownload(service, id, from)).toBe(true)
    expect(inner).toEqual([false])
    expect(from.startDrag).toHaveBeenCalledTimes(1)
    expect(dragDownload(service, id, from)).toBe(true)
  })

  it('answers false when the system refuses, and is ready for the next drag', () => {
    const { service, id } = made()
    expect(dragDownload(service, id, source(vi.fn(() => { throw new Error('no') })))).toBe(false)
    expect(dragDownload(service, id, source())).toBe(true)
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
