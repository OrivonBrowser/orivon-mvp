import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OffscreenDocuments } from '../../types.js'
import { installOffscreen } from '../offscreen.js'

const views = vi.hoisted(() => ({ made: [] as any[], options: [] as any[], load: undefined as undefined | (() => Promise<void>) }))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  class Contents extends Emitter {
    destroyed = false
    crashed = false
    loaded: string[] = []
    opener: ((details: unknown) => { action: string }) | undefined
    isDestroyed (): boolean { return this.destroyed }
    isCrashed (): boolean { return this.crashed }
    close = vi.fn(() => { this.destroyed = true; this.emit('destroyed') })
    setWindowOpenHandler (handler: (details: unknown) => { action: string }): void { this.opener = handler }
    async loadURL (url: string): Promise<void> { this.loaded.push(url); await views.load?.() }
  }
  return {
    WebContentsView: class {
      webContents = new Contents()
      constructor (options: unknown) { views.options.push(options); views.made.push(this.webContents) }
    }
  }
})

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const GOOD = { url: 'offscreen.html', reasons: ['TESTING'], justification: 'a test' }

function setup (): { call: (name: string, id?: string, params?: unknown) => any, documents: OffscreenDocuments, unload: (id: string) => void, permissions: unknown[], session: object } {
  const handlers = new Map<string, (...args: any[]) => unknown>()
  const permissions: unknown[] = []
  const events = new EventEmitter()
  const session = { extensions: events }
  const router = { handle: (name: string, run: any, options: any) => { handlers.set(name, run); permissions.push([name, options.permission]) } }
  const documents = installOffscreen({ session, router } as never)
  return {
    call: (name, id = A, params) => handlers.get(`offscreen.${name}`)?.({ extension: { id } }, params),
    documents,
    unload: (id) => { events.emit('extension-unloaded', {}, { id }) },
    permissions,
    session
  }
}

beforeEach(() => { views.made.length = 0; views.options.length = 0; views.load = undefined })

describe('chrome.offscreen', () => {
  it('registers its three methods, each needing the offscreen permission', () => {
    expect(setup().permissions).toEqual([
      ['offscreen.createDocument', 'offscreen'], ['offscreen.closeDocument', 'offscreen'], ['offscreen.hasDocument', 'offscreen']
    ])
  })

  it('builds one hidden sandboxed view of the session with dialogs off, and loads the own page', async () => {
    const { call, documents, session } = setup()
    await call('createDocument', A, GOOD)
    expect(views.options).toEqual([{ webPreferences: { session, sandbox: true, disableDialogs: true } }])
    expect(views.made[0].loaded).toEqual([`chrome-extension://${A}/offscreen.html`])
    expect(views.made[0].opener?.({})).toEqual({ action: 'deny' })
    expect(documents.documentOf(A)).toBe(views.made[0])
    expect(documents.documentOf(B)).toBeUndefined()
    expect(call('hasDocument')).toBe(true)
    expect(call('hasDocument', B)).toBe(false)
  })

  it('keeps one document per extension, loading ones included', async () => {
    const { call } = setup()
    let finish = (): void => {}
    views.load = async () => { await new Promise<void>((resolve) => { finish = resolve }) }
    const first = call('createDocument', A, GOOD)
    await expect(call('createDocument', A, GOOD)).rejects.toThrow('Only a single offscreen document may be created.')
    finish()
    await first
    await expect(call('createDocument', A, {})).rejects.toThrow('Only a single offscreen document may be created.')
    views.load = undefined
    await call('createDocument', B, GOOD)
    expect(views.made).toHaveLength(2)
  })

  it.each([
    [undefined, /reason is required/],
    [{ ...GOOD, reasons: 'TESTING' }, /reason is required/],
    [{ ...GOOD, reasons: [] }, /reason is required/],
    [{ ...GOOD, reasons: ['TESTING', 'MINING'] }, /Invalid reason: MINING/],
    [{ ...GOOD, reasons: [{ toString: 1 }] }, /Invalid reason: object/],
    [{ ...GOOD, justification: '' }, /justification/],
    [{ ...GOOD, justification: 4 }, /justification/],
    [{ ...GOOD, url: undefined }, /page of this extension/],
    [{ ...GOOD, url: '' }, /page of this extension/],
    [{ ...GOOD, url: `chrome-extension://${B}/x.html` }, /page of this extension/],
    [{ ...GOOD, url: `chrome-extension://user@${A}/x.html` }, /page of this extension/],
    [{ ...GOOD, url: 'https://example.test/' }, /page of this extension/],
    [{ ...GOOD, url: 'data:text/html,x' }, /page of this extension/],
    [{ ...GOOD, url: '//[' }, /page of this extension/]
  ])('refuses %j and creates nothing', async (params, message) => {
    const { call } = setup()
    await expect(call('createDocument', A, params)).rejects.toThrow(message)
    expect(views.made).toHaveLength(0)
  })

  it('accepts an absolute address of its own', async () => {
    const { call } = setup()
    await call('createDocument', A, { ...GOOD, url: `chrome-extension://${A}/deep/page.html?q=1` })
    expect(views.made[0].loaded).toEqual([`chrome-extension://${A}/deep/page.html?q=1`])
  })

  it('rejects with the load error, closes the view and allows another try', async () => {
    const { call } = setup()
    views.load = async () => { throw new Error('ERR_FILE_NOT_FOUND') }
    await expect(call('createDocument', A, GOOD)).rejects.toThrow('ERR_FILE_NOT_FOUND')
    expect(views.made[0].close).toHaveBeenCalled()
    expect(call('hasDocument')).toBe(false)
    views.load = undefined
    await call('createDocument', A, GOOD)
  })

  it('keeps the main frame on the own origin and leaves subframes alone', async () => {
    const { call } = setup()
    await call('createDocument', A, GOOD)
    for (const name of ['will-navigate', 'will-redirect']) {
      const tried = (url: string, isMainFrame: boolean): boolean => {
        const preventDefault = vi.fn()
        views.made[0].emit(name, { url, isMainFrame, preventDefault })
        return preventDefault.mock.calls.length > 0
      }
      expect(tried('https://example.test/', true)).toBe(true)
      expect(tried(`chrome-extension://${B}/`, true)).toBe(true)
      expect(tried(`chrome-extension://${A}/other.html`, true)).toBe(false)
      expect(tried('https://example.test/', false)).toBe(false)
    }
  })

  it('forgets a crashed document at once and never closes it', async () => {
    const { call, documents } = setup()
    await call('createDocument', A, GOOD)
    views.made[0].crashed = true
    expect(call('hasDocument')).toBe(false)
    views.made[0].emit('render-process-gone')
    expect(documents.documentOf(A)).toBeUndefined()
    await call('createDocument', A, GOOD)
    call('closeDocument')
    expect(views.made[0].close).not.toHaveBeenCalled()
  })

  it('a late event of an old document leaves the newer one', async () => {
    const { call, documents } = setup()
    await call('createDocument', A, GOOD)
    call('closeDocument')
    await call('createDocument', A, GOOD)
    views.made[0].emit('render-process-gone')
    views.made[0].emit('destroyed')
    expect(documents.documentOf(A)).toBe(views.made[1])
  })

  it('forgets a destroyed document', async () => {
    const { call } = setup()
    await call('createDocument', A, GOOD)
    views.made[0].emit('destroyed')
    expect(call('hasDocument')).toBe(false)
  })

  it('closeDocument closes, resolves also with nothing to close, and frees the slot at once', async () => {
    const { call } = setup()
    expect(call('closeDocument')).toBeUndefined()
    await call('createDocument', A, GOOD)
    call('closeDocument')
    expect(views.made[0].close).toHaveBeenCalled()
    await call('createDocument', A, GOOD)
  })

  it('an unload closes that extension\'s document only', async () => {
    const { call, unload } = setup()
    await call('createDocument', A, GOOD)
    await call('createDocument', B, GOOD)
    unload(A)
    expect(call('hasDocument', A)).toBe(false)
    expect(views.made[0].close).toHaveBeenCalled()
    expect(call('hasDocument', B)).toBe(true)
  })

  it.each(['unload', 'close'])('a load still under way is rejected on %s, never left hanging', async (how) => {
    const { call, unload } = setup()
    views.load = async () => { await new Promise<void>(() => {}) }
    const pending = call('createDocument', A, GOOD)
    if (how === 'unload') unload(A)
    else call('closeDocument')
    await expect(pending).rejects.toThrow(/closed before it finished loading/)
  })
})
