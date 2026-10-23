import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'

// storage-document.ts imports WebContentsView from 'electron' at module scope, so the view is mocked the way
// ../../sessions/tests/web-context-host.test.ts mocks it: enough of a web contents to be driven and torn down.

interface FakeContents {
  loadURL: ReturnType<typeof vi.fn>
  executeJavaScriptInIsolatedWorld: ReturnType<typeof vi.fn>
  setAudioMuted: ReturnType<typeof vi.fn>
  setWebRTCIPHandlingPolicy: ReturnType<typeof vi.fn>
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  once: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  isDestroyed: ReturnType<typeof vi.fn>
  emit: (event: string, ...args: unknown[]) => void
  settledAt: string
  destroyed: boolean
}

const state = vi.hoisted(() => ({
  queue: [] as unknown[],
  created: [] as unknown[],
  options: [] as unknown[]
}))

function makeContents (settledAt: string): FakeContents {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const add = (event: string, listener: (...args: unknown[]) => void): void => { listeners.set(event, [...(listeners.get(event) ?? []), listener]) }
  const wc: FakeContents = {
    settledAt,
    destroyed: false,
    loadURL: vi.fn(async () => {}),
    executeJavaScriptInIsolatedWorld: vi.fn(async (_world: number, scripts: Array<{ code: string }>) => scripts[0]?.code === 'self.origin' ? wc.settledAt : 'ran'),
    setAudioMuted: vi.fn(),
    setWebRTCIPHandlingPolicy: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    on: vi.fn(add),
    once: vi.fn(add),
    close: vi.fn(() => { wc.destroyed = true }),
    isDestroyed: vi.fn(() => wc.destroyed),
    emit: (event, ...args) => { for (const listener of listeners.get(event) ?? []) listener(...args) }
  }
  return wc
}

vi.mock('electron', () => ({
  WebContentsView: class {
    webContents: unknown
    constructor (options?: unknown) {
      state.options.push(options)
      this.webContents = state.queue.shift()
      state.created.push(this.webContents)
    }
  }
}))

const { openStorageDocument, isStorageDocument, storageDocumentOpen, RUN_TIMEOUT_MS, STORAGE_WORLD_ID } = await import('../storage-document.js')

const ORIGIN = 'https://example.com'
const SESSION = { id: 'session' } as unknown as Session

function next (settledAt: string = ORIGIN): FakeContents {
  const wc = makeContents(settledAt)
  state.queue.push(wc)
  return wc
}

beforeEach(() => {
  state.queue.length = 0
  state.created.length = 0
  state.options.length = 0
})

afterEach(() => { vi.useRealTimers() })

describe('openStorageDocument', () => {
  it('loads the empty document with the site origin as its base and checks it settled there', async () => {
    const wc = next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    const [url, options] = wc.loadURL.mock.calls[0] as [string, { baseURLForDataURL: string }]
    expect(url).toContain('data:text/html,')
    expect(options.baseURLForDataURL).toBe(`${ORIGIN}/`)
    expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledWith(STORAGE_WORLD_ID, [{ code: 'self.origin' }])
    document.close()
  })

  it('is sandboxed, isolated, offscreen, preload-free, silent and refuses dialogs, in the session it was given', async () => {
    next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    expect(state.options[0]).toEqual({
      webPreferences: {
        session: SESSION, sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false, disableDialogs: true
      }
    })
    document.close()
  })

  it('mutes audio, disables non-proxied WebRTC and denies popups', async () => {
    const wc = next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    expect(wc.setAudioMuted).toHaveBeenCalledWith(true)
    expect(wc.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith('disable_non_proxied_udp')
    expect(wc.setWindowOpenHandler).toHaveBeenCalled()
    document.close()
  })

  it('refuses a document that settles at another origin, and destroys it', async () => {
    const wc = next('https://elsewhere.example')
    await expect(openStorageDocument(SESSION, ORIGIN)).rejects.toThrow(/settled at https:\/\/elsewhere\.example/)
    expect(wc.close).toHaveBeenCalled()
    expect(storageDocumentOpen(ORIGIN)).toBe(false)
  })

  it('runs code in the isolated world and returns what it evaluates to', async () => {
    const wc = next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    expect(await document.run('1 + 1')).toBe('ran')
    expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenLastCalledWith(STORAGE_WORLD_ID, [{ code: '1 + 1' }])
    document.close()
  })

  it('gives up a run after the time limit', async () => {
    vi.useFakeTimers()
    const wc = next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    wc.executeJavaScriptInIsolatedWorld.mockImplementationOnce(async () => await new Promise(() => {}))
    const outcome = expect(document.run('never')).rejects.toThrow(/did not answer within 30000 ms/)
    await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS)
    await outcome
    document.close()
  })

  it('rejects a run when the renderer process is gone', async () => {
    const wc = next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    wc.executeJavaScriptInIsolatedWorld.mockImplementationOnce(async () => await new Promise(() => {}))
    const outcome = expect(document.run('hangs')).rejects.toThrow(/renderer is gone: crashed/)
    wc.emit('render-process-gone', {}, { reason: 'crashed' })
    await outcome
    document.close()
  })

  it('counts as a storage document until it is closed, and close is idempotent', async () => {
    const wc = next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    expect(isStorageDocument(wc as never)).toBe(true)
    expect(storageDocumentOpen(ORIGIN)).toBe(true)
    document.close()
    document.close()
    expect(isStorageDocument(wc as never)).toBe(false)
    expect(storageDocumentOpen(ORIGIN)).toBe(false)
    expect(wc.close).toHaveBeenCalledTimes(1)
  })

  it('a second close of a finished document leaves the next document of the origin held', async () => {
    next()
    const first = await openStorageDocument(SESSION, ORIGIN)
    next()
    const waiting = openStorageDocument(SESSION, ORIGIN)
    first.close()
    const second = await waiting
    first.close()
    expect(storageDocumentOpen(ORIGIN)).toBe(true)
    second.close()
    expect(storageDocumentOpen(ORIGIN)).toBe(false)
  })

  it('gives up a load that never settles, and lets the next document of the origin proceed', async () => {
    vi.useFakeTimers()
    const stuck = next()
    stuck.loadURL.mockImplementationOnce(async () => await new Promise(() => {}))
    const outcome = expect(openStorageDocument(SESSION, ORIGIN)).rejects.toThrow(/did not answer within 30000 ms/)
    await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS)
    await outcome
    expect(stuck.close).toHaveBeenCalled()
    expect(storageDocumentOpen(ORIGIN)).toBe(false)
    next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    expect(storageDocumentOpen(ORIGIN)).toBe(true)
    document.close()
  })

  it('serialises documents of one origin and lets another origin proceed', async () => {
    next()
    const document = await openStorageDocument(SESSION, ORIGIN)
    const other = next('https://other.example')
    const otherDocument = await openStorageDocument(SESSION, 'https://other.example')
    expect(other.loadURL).toHaveBeenCalledTimes(1)
    const second = next()
    let secondOpened = false
    const waiting = openStorageDocument(SESSION, ORIGIN).then((opened) => { secondOpened = true; return opened })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(secondOpened).toBe(false)
    expect(second.loadURL).not.toHaveBeenCalled()
    document.close()
    const reopened = await waiting
    expect(secondOpened).toBe(true)
    expect(second.loadURL).toHaveBeenCalledTimes(1)
    reopened.close()
    otherDocument.close()
  })
})
