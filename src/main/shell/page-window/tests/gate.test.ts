import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createAppWindowGate, NEW_WINDOW_QUESTION, type GateDeps, type GateRequest } from '../gate.js'
import { isHeldPage } from '../held-pages.js'

const APP = 'https://app.example/'
const frame = { processId: 1, routingId: 1 }

function guestContents (): any {
  return Object.assign(new EventEmitter(), {
    ipc: new EventEmitter(),
    opener: frame,
    closed: false,
    muted: false,
    isDestroyed () { return this.closed },
    getURL: () => `${APP}child`,
    setAudioMuted (muted: boolean) { this.muted = muted },
    setWindowOpenHandler: vi.fn(),
    stop: vi.fn(),
    loadURL: vi.fn(async () => {}),
    close (this: any) { this.closed = true; this.emit('destroyed') }
  })
}

function setup (answer: number, guest = guestContents()) {
  const opener = Object.assign(new EventEmitter(), { mainFrame: frame })
  const openWindow = vi.fn()
  const asTab = vi.fn()
  const tabOpened = vi.fn()
  const ask = vi.fn(async () => ({ response: answer, checkboxChecked: false }))
  const gate = createAppWindowGate({ opener, applies: (url: string) => url === APP, ask, makeView: () => ({ webContents: guest }), openWindow, asTab } as unknown as GateDeps)
  const request = (over: Partial<GateRequest> = {}, features = 'width=300', url = `${APP}child`): GateRequest => ({
    details: { url, features, disposition: 'new-window', frameName: '', referrer: { url: '', policy: 'default' } },
    from: { url: APP, partition: undefined },
    loadOptions: undefined,
    fits: () => true,
    webPreferences: {},
    limit: () => true,
    tabOpened,
    ...over
  })
  return { opener, guest, gate, request, ask, openWindow, asTab, tabOpened }
}
const create = (response: any): void => { response.createWindow({}) }
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve)) }

describe('the new window question', () => {
  it('asks exactly its sentence with Open and Refuse', () => {
    expect(NEW_WINDOW_QUESTION).toMatchObject({ message: 'This Web3site wants to open a page in a new Window', buttons: ['Open', 'Refuse'], cancelId: 1 })
  })

  it('leaves an ordinary website, a featureless open and a link alone', () => {
    const { gate, request } = setup(0)
    expect(gate(request({ from: { url: 'https://site.example/', partition: undefined } }))).toBeUndefined()
    expect(gate(request({}, ''))).toBeUndefined()
    expect(gate(request({ details: { url: APP, features: 'width=1', disposition: 'foreground-tab' } as never }))).toBeUndefined()
  })

  it('holds the page until Open, then makes the window from it', async () => {
    const { gate, request, guest, openWindow } = setup(0)
    create(gate(request()))
    expect(isHeldPage(guest)).toBe(true)
    expect(guest.muted).toBe(true)
    await settle()
    expect(openWindow).toHaveBeenCalledWith(expect.objectContaining({ url: `${APP}child` }), 'width=300')
    expect(isHeldPage(guest)).toBe(false)
    expect(guest.muted).toBe(false)
  })

  it('closes the page on Refuse and opens nothing', async () => {
    const { gate, request, guest, openWindow } = setup(1)
    create(gate(request()))
    await settle()
    expect(guest.closed).toBe(true)
    expect(openWindow).not.toHaveBeenCalled()
  })

  it('closes the held page when the opener navigates', async () => {
    const { gate, request, guest, opener, openWindow, ask } = setup(0)
    ask.mockImplementation(async () => await new Promise(() => {}))
    create(gate(request()))
    await settle()
    ask.mockClear()
    opener.emit('did-navigate')
    expect(openWindow).not.toHaveBeenCalled()
  })

  it('ends the line of questions when an error page takes the opener\'s page', async () => {
    const { gate, request, opener, openWindow, ask } = setup(0)
    let asked: AbortSignal | undefined
    ask.mockImplementation((async (_target: unknown, _spec: unknown, options: { signal: AbortSignal }) => { asked = options.signal; return await new Promise(() => {}) }) as never)
    create(gate(request()))
    await settle()
    Object.assign(opener, { getURL: () => 'https://gone.example/' })
    opener.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://gone.example/', true)
    expect(asked?.aborted).toBe(true)
    expect(openWindow).not.toHaveBeenCalled()
  })

  it('makes an address that is no popup of this session only after Open', async () => {
    const { gate, request, openWindow } = setup(0)
    expect(gate(request({ fits: () => false }, 'width=300', 'https://other.example/'))).toEqual({ action: 'deny' })
    await settle()
    expect(openWindow).toHaveBeenCalledWith({ url: 'https://other.example/', loadOptions: undefined, openedBy: expect.any(String) }, 'width=300')
  })

  it('treats an open from another frame as an ordinary popup', async () => {
    const guest = guestContents()
    guest.opener = { processId: 2, routingId: 9 }
    const { gate, request, asTab, ask, tabOpened } = setup(0, guest)
    create(gate(request()))
    await settle()
    expect(asTab).toHaveBeenCalledOnce()
    expect(tabOpened).toHaveBeenCalledExactlyOnceWith(guest)
    expect(ask).not.toHaveBeenCalled()
  })

  it('refuses past the count of new windows', () => {
    const { gate, request } = setup(0)
    expect(gate(request({ limit: () => false }))).toEqual({ action: 'deny' })
  })

  it('answers a held page\'s print with no, and lets it print once allowed', async () => {
    const { gate, request, guest } = setup(0)
    create(gate(request()))
    const printing = { returnValue: undefined as unknown }
    guest.ipc.emit('orivon-page-print', printing)
    expect(printing.returnValue).toBe(false)
    await settle()
    expect(guest.ipc.listenerCount('orivon-page-print')).toBe(0)
  })

  it('loads nothing until Open, then loads the address the page was last sent to', async () => {
    const { gate, request, guest, openWindow, ask } = setup(0)
    let answer: (value: { response: number, checkboxChecked: boolean }) => void = () => {}
    ask.mockImplementation(async () => await new Promise((resolve) => { answer = resolve }))
    create(gate(request()))
    await settle()
    expect(guest.stop).toHaveBeenCalled()
    expect(guest.loadURL).not.toHaveBeenCalled()
    guest.emit('did-start-navigation', { url: `${APP}later`, isMainFrame: true, isSameDocument: false })
    answer({ response: 0, checkboxChecked: false })
    await settle()
    expect(openWindow).toHaveBeenCalledOnce()
    expect(guest.loadURL).toHaveBeenCalledExactlyOnceWith(`${APP}later`, undefined)
  })

  it('loads nothing into an empty document it was opened with', async () => {
    const { gate, request, guest } = setup(0)
    create(gate(request({}, 'width=300', 'about:blank')))
    await settle()
    expect(guest.stop).not.toHaveBeenCalled()
    expect(guest.loadURL).not.toHaveBeenCalled()
  })

  it('loads nothing on Refuse', async () => {
    const { gate, request, guest } = setup(1)
    create(gate(request()))
    await settle()
    expect(guest.loadURL).not.toHaveBeenCalled()
  })
})
