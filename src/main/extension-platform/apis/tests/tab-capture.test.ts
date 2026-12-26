import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetExtensionPolicy, setExtensionPolicy } from '../../policy.js'
import { installTabCapture } from '../tab-capture.js'

vi.mock('electron', () => ({ session: {} }))

/** As Electron's: once destroyed, nearly every read throws. */
class Contents extends EventEmitter {
  destroyed = false
  muted = false
  pending: string | undefined
  constructor (private readonly number: number, public url: string, public session: unknown) { super() }
  private live (): void { if (this.destroyed) throw new Error('Object has been destroyed') }
  get id (): number { this.live(); return this.number }
  get audioMuted (): boolean { this.live(); return this.muted }
  get mainFrame (): { url: string } { this.live(); return { url: this.url } }
  getURL (): string { this.live(); return this.pending ?? this.url }
  isDestroyed (): boolean { return this.destroyed }
  setAudioMuted (value: boolean): void { this.live(); this.muted = value }
  getMediaSourceId (_consumer: unknown): string { this.live(); return `stream-${String(this.number)}` }
  destroy (): void { this.destroyed = true; this.emit('destroyed') }
}

const A = 'ext-a'
const B = 'ext-b'
const WEB = 'http://example.test/'

function setup (): any {
  const events = new EventEmitter()
  const session = { extensions: events }
  const tabs = new Map<number, Contents>()
  const make = (id: number, url = WEB): Contents => {
    const made = new Contents(id, url, session)
    tabs.set(id, made)
    return made
  }
  const offscreen = new Map<string, Contents>()
  for (const [index, id] of [A, B].entries()) offscreen.set(id, new Contents(100 + index, `chrome-extension://${id}/offscreen.html`, session))
  const handlers = new Map<string, (...args: any[]) => any>()
  const permissions: unknown[] = []
  const send = vi.fn()
  const front = { tab: undefined as Contents | undefined }
  installTabCapture({
    session,
    router: { send, handle: (name: string, run: any, options: any) => { handlers.set(name, run); permissions.push([name, options.permission]) } },
    record: { tabById: (id: number) => tabs.get(id), currentWindow: () => ({}), frontTab: () => front.tab }
  } as never, { documentOf: (id) => offscreen.get(id) as never })
  return {
    make,
    offscreen,
    send,
    front,
    permissions,
    capture: (id = A, targetTabId?: number, consumerTabId?: number) => handlers.get('tabCapture.getMediaStreamId')?.({ extension: { id } }, { targetTabId, consumerTabId }),
    captured: (id = A) => handlers.get('tabCapture.getCapturedTabs')?.({ extension: { id } }),
    unload: (id: string) => { events.emit('extension-unloaded', {}, { id }) },
    told: (status: string) => send.mock.calls.filter((call) => call[2].status === status).map((call) => [call[0], call[2].tabId])
  }
}

const used = new Set<string>()
const recorded = vi.fn()
const asked = vi.fn((id: string, tabId: number) => used.has(`${id} ${String(tabId)}`))
const heard: Array<[unknown, boolean]> = []

beforeEach(() => {
  vi.useFakeTimers()
  used.clear()
  heard.length = 0
  recorded.mockClear()
  asked.mockClear()
  setExtensionPolicy({
    wasInvokedOn: () => true,
    recordCaptureGrant: recorded,
    captureGrantUsed: asked,
    captureChanged: (tab, captured) => { heard.push([tab, captured]) }
  })
})

afterEach(() => {
  vi.useRealTimers()
  resetExtensionPolicy()
})

describe('starting a capture', () => {
  it('registers its methods, each needing the tabCapture permission', () => {
    expect(setup().permissions).toEqual([['tabCapture.getMediaStreamId', 'tabCapture'], ['tabCapture.getCapturedTabs', 'tabCapture']])
  })

  it('answers the source id, mutes, records one grant and tells the extension before it answers', () => {
    const { make, capture, send, captured } = setup()
    const tab = make(1)
    expect(capture(A, 1)).toBe('stream-1')
    expect(tab.muted).toBe(true)
    expect(recorded.mock.calls).toEqual([[A, 1]])
    expect(send.mock.calls).toEqual([[A, 'tabCapture.onStatusChanged', { tabId: 1, status: 'active', fullscreen: false }]])
    expect(captured()).toEqual([{ tabId: 1, status: 'active', fullscreen: false }])
    expect(captured(B)).toEqual([])
  })

  it('takes the front tab of the current window without targetTabId', () => {
    const { make, capture, front } = setup()
    expect(() => capture(A)).toThrow('No tab to capture.')
    front.tab = make(7)
    expect(capture(A)).toBe('stream-7')
  })

  it.each([
    ['an unknown tab', (s: any) => s.capture(A, 9), /No tab/],
    ['a tab of another session', (s: any) => { s.make(1).session = {}; return s.capture(A, 1) }, /another session/],
    ['an extension page', (s: any) => { s.make(1, 'chrome-extension://ext-a/popup.html'); return s.capture(A, 1) }, /only an http\(s\) tab/],
    ['a web address loading over an extension page', (s: any) => { s.make(1, 'chrome-extension://x/p.html').pending = WEB; return s.capture(A, 1) }, /only an http\(s\) tab/],
    ['a page loading over a web one', (s: any) => { s.make(1).pending = 'file:///etc/passwd'; return s.capture(A, 1) }, /only an http\(s\) tab/],
    ['no invocation', (s: any) => { setExtensionPolicy({ wasInvokedOn: () => 1 as never }); s.make(1); return s.capture(A, 1) }, /has not been invoked for the current page \(see activeTab permission\)\. Chrome pages cannot be captured\./],
    ['no document to consume', (s: any) => { s.offscreen.clear(); s.make(1); return s.capture(A, 1) }, /No page to use/],
    ['an unknown consumer tab, with no fallback', (s: any) => { s.make(1); return s.capture(A, 1, 9) }, /No page to use/]
  ])('refuses %s, muting, recording and telling nothing', (_name, attempt, message) => {
    const subject = setup()
    expect(() => attempt(subject)).toThrow(message)
    expect(recorded).not.toHaveBeenCalled()
    expect(subject.send).not.toHaveBeenCalled()
    expect(heard).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('refuses every call while no invocation check is supplied', () => {
    resetExtensionPolicy()
    const { make, capture } = setup()
    make(1)
    expect(() => capture(A, 1)).toThrow(/has not been invoked/)
  })

  it('refuses a second capture of an active pair, without a new grant or timer', async () => {
    const { make, capture } = setup()
    make(1)
    capture(A, 1)
    expect(() => capture(A, 1)).toThrow(/Cannot capture a tab with an active stream\./)
    expect(recorded).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(asked.mock.calls).toEqual([[A, 1]])
  })

  it('a second extension adds nothing on the tab', () => {
    const { make, capture, told } = setup()
    const tab = make(1)
    capture(A, 1)
    capture(B, 1)
    expect(tab.listenerCount('destroyed')).toBe(1)
    expect(tab.listenerCount('did-navigate')).toBe(1)
    expect(heard).toEqual([[tab, true]])
    expect(told('active')).toEqual([[A, 1], [B, 1]])
  })
})

describe('ending a capture', () => {
  it('releases only the unused one after ten seconds; a used one never ends by time', async () => {
    const { make, capture, told } = setup()
    const [one, two] = [make(1), make(2)]
    used.add(`${A} 2`)
    capture(A, 1)
    capture(A, 2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect([one.muted, two.muted]).toEqual([false, true])
    expect(told('stopped')).toEqual([[A, 1]])
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(two.muted).toBe(true)
  })

  it('an ended capture takes its timer with it', async () => {
    const { make, capture, unload } = setup()
    const tab = make(1)
    capture(A, 1)
    unload(A)
    await vi.advanceTimersByTimeAsync(5_000)
    capture(A, 1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(tab.muted).toBe(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(tab.muted).toBe(false)
  })

  it('takes its listeners off, and a new capture attaches one fresh pair', async () => {
    const { make, capture, offscreen } = setup()
    const tab = make(1)
    const consumer = offscreen.get(A)
    capture(A, 1)
    await vi.advanceTimersByTimeAsync(10_000)
    for (const subject of [tab, consumer]) expect(subject.eventNames()).toEqual([])
    capture(A, 1)
    expect(tab.listenerCount('destroyed')).toBe(1)
    expect(tab.listenerCount('did-navigate')).toBe(1)
  })

  it('restores what the tab had, and leaves a tab the person unmuted', () => {
    const { make, capture, unload } = setup()
    const muted = make(1)
    muted.muted = true
    capture(A, 1)
    unload(A)
    expect(muted.muted).toBe(true)
    capture(A, 1)
    muted.muted = false
    unload(A)
    expect(muted.muted).toBe(false)
  })

  it('a closed tab ends every capture of it without throwing, and each extension hears it once', () => {
    const { make, capture, told, unload, captured } = setup()
    const tab = make(1)
    capture(A, 1)
    capture(B, 1)
    expect(() => { tab.destroy() }).not.toThrow()
    expect(told('stopped')).toEqual([[A, 1], [B, 1]])
    expect(heard).toEqual([[tab, true], [tab, false]])
    expect(captured()).toEqual([])
    unload(A)
    expect(told('stopped')).toHaveLength(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('goes on across web navigations and ends on any other page', () => {
    const { make, capture } = setup()
    const tab = make(1)
    capture(A, 1)
    for (const url of ['http://example.test/other', 'https://granted.example/app']) {
      tab.url = url
      tab.emit('did-navigate')
      expect(tab.muted).toBe(true)
    }
    tab.url = 'chrome-extension://someone-else/page.html'
    tab.emit('did-navigate')
    expect(tab.muted).toBe(false)
  })

  it.each(['destroyed', 'render-process-gone'])('a consumer\'s %s ends the captures into it and no other', (event) => {
    const { make, capture, offscreen, told } = setup()
    const [one, two, three] = [make(1), make(2), make(3)]
    make(4)
    capture(A, 1)
    capture(B, 3)
    capture(A, 2, 4)
    const consumer = offscreen.get(A)
    if (event === 'destroyed') consumer.destroy()
    else consumer.emit(event)
    expect([one.muted, two.muted, three.muted]).toEqual([false, true, true])
    expect(told('stopped')).toEqual([[A, 1]])
  })

  it('a crashed consumer that captures again is watched again, with one set of listeners', () => {
    const { make, capture, offscreen } = setup()
    const [one] = [make(1), make(2)]
    const consumer = offscreen.get(A)
    capture(A, 1)
    capture(A, 2)
    expect(consumer.listenerCount('destroyed')).toBe(1)
    consumer.emit('render-process-gone')
    capture(A, 1)
    consumer.emit('render-process-gone')
    expect(one.muted).toBe(false)
  })

  it('a consumer that navigates ends the captures it was using, not an id still waiting', () => {
    const { make, capture, offscreen } = setup()
    const [one, two] = [make(1), make(2)]
    used.add(`${A} 1`)
    capture(A, 1)
    capture(A, 2)
    offscreen.get(A).emit('did-navigate')
    expect([one.muted, two.muted]).toEqual([false, true])
  })

  it('an unload ends that extension\'s captures and no other\'s', () => {
    const { make, capture, unload, told } = setup()
    const tab = make(1)
    capture(A, 1)
    capture(B, 1)
    unload(A)
    expect(tab.muted).toBe(true)
    expect(heard).toEqual([[tab, true]])
    expect(told('stopped')).toEqual([[A, 1]])
    unload(B)
    expect(tab.muted).toBe(false)
    expect(heard).toEqual([[tab, true], [tab, false]])
  })
})
