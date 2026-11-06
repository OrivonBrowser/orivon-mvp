import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeGuestView, fakeWindow } from './panel-fakes.js'
import type { FakeWindow } from './panel-fakes.js'
import { createSidePanel, guestEntries, setGuestEntries, sidePanelInsets, wireSidePanel } from '../side-panel-host.js'
import type { PanelHost } from '../side-panel-host.js'
import { FRAME_HEIGHT, FULL_PAGE_MIN, HEADER_HEIGHT } from '../side-panel-model.js'
import { MemorySidePanelStore } from '../side-panel-store.js'
import { registerStore } from '../side-panel-stores.js'

let win: FakeWindow
let host: PanelHost

const AGENT = 'ai:agent'

beforeEach(() => {
  setGuestEntries([])
  setGuestEntries([], 'ai-agent')
  win = fakeWindow()
  registerStore(win.ctx.services, new MemorySidePanelStore())
  wireSidePanel(win.ctx.window.window, win.wiring)
  host = createSidePanel(win.ctx)
  setGuestEntries([{ id: AGENT, title: 'AI agent' }], 'ai-agent')
})

describe('entries kept by the one that published them', () => {
  it('lists the entries of every publisher, and replacing one publisher\'s leaves the others\' alone', () => {
    setGuestEntries([{ id: 'ext:one', title: 'One' }])
    expect(guestEntries().map((entry) => entry.id)).toEqual([AGENT, 'ext:one'])
    setGuestEntries([], 'ai-agent')
    expect(guestEntries().map((entry) => entry.id)).toEqual(['ext:one'])
    setGuestEntries([{ id: AGENT, title: 'AI agent' }], 'ai-agent')
    setGuestEntries([])
    expect(guestEntries().map((entry) => entry.id)).toEqual([AGENT])
  })

  it('only takes the entry named ai:agent for an AI agent, and rejects a malformed id', () => {
    setGuestEntries([{ id: 'ai:../x', title: 'Bad' }, { id: 'other:one', title: 'Bad' }], 'ai-agent')
    expect(guestEntries()).toEqual([])
  })

  it('tells every window\'s picker when an entry arrives', () => {
    host.open()
    win.sent.length = 0
    setGuestEntries([{ id: AGENT, title: 'AI agent' }], 'ai-agent')
    expect(win.sent.at(-1)).toEqual({ type: 'guests', guests: [{ id: AGENT, title: 'AI agent' }] })
  })
})

describe('a guest the browser frames', () => {
  const frame = { name: 'Helper', site: 'agent.example' }

  it('starts its page under a strip that names it, below the header', () => {
    const guest = fakeGuestView()
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: guest.view, frame })
    const bare = host.bodyBounds()
    expect(guest.bounds.at(-1)).toEqual(bare)
    expect(bare?.y).toBe(76 + HEADER_HEIGHT + FRAME_HEIGHT)
    expect(host.guestSummary()).toEqual({ id: AGENT, title: 'AI agent', frame, full: false })
  })

  it('has no strip, and its page at the header, when it is given no frame', () => {
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view })
    expect(host.bodyBounds()?.y).toBe(76 + HEADER_HEIGHT)
  })

  it('runs the guest\'s Stop when the page of the panel asks for it, and never a guest\'s that is gone', () => {
    const stop = vi.fn()
    host.guestAction('stop')
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame, stop })
    host.guestAction('stop')
    expect(stop).toHaveBeenCalledTimes(1)
    host.close()
    host.guestAction('stop')
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('contains a Stop that throws, so the panel stays usable', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame, stop: () => { throw new Error('broken') } })
    expect(() => { host.guestAction('stop') }).not.toThrow()
    error.mockRestore()
  })

  it('widens across the page area on the full view, fixes its limits there, and comes back beside the page', () => {
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame })
    expect(host.width()).toBe(360)
    win.relayout.mockClear()

    host.guestAction('full')
    expect(host.width()).toBe(1280 - FULL_PAGE_MIN)
    expect(sidePanelInsets(win.ctx.window.window)).toEqual({ left: 0, right: 1280 - FULL_PAGE_MIN })
    expect(host.limits()).toEqual({ min: 1280 - FULL_PAGE_MIN, max: 1280 - FULL_PAGE_MIN, reset: 1280 - FULL_PAGE_MIN })
    expect(host.guestSummary()?.full).toBe(true)
    expect(win.relayout).toHaveBeenCalled()
    expect(win.sent.some((event) => (event as { type?: string }).type === 'view' && (event as { guest?: { full?: boolean } }).guest?.full === true)).toBe(true)

    host.guestAction('full')
    expect(host.width()).toBe(360)
    expect(host.guestSummary()?.full).toBe(false)
  })

  it('ignores a resize while it is shown in full, and is not full again after it has left the panel', async () => {
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame })
    host.guestAction('full')
    host.resize(500)
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(host.width()).toBe(1280 - FULL_PAGE_MIN)
    host.choose('history')
    expect(host.width()).toBe(360)
  })

  it('has no full view for a guest with no frame', () => {
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', notice: { text: 'No agent.' } })
    host.guestAction('full')
    expect(host.width()).toBe(360)
  })
})

describe('a guest that has only words', () => {
  it('shows the words and a link, attaches no view, and follows the link when asked', () => {
    const link = vi.fn()
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', notice: { text: 'No AI agent is in use.', link: 'Open Integrations' }, link })
    expect(host.guestSummary()).toEqual({ id: AGENT, title: 'AI agent', notice: { text: 'No AI agent is in use.', link: 'Open Integrations' } })
    expect(win.children).toEqual([])
    host.guestAction('link')
    expect(link).toHaveBeenCalledTimes(1)
  })

  it('is replaced by the page of the agent once it is ready, and the words\' owner is told nothing twice', () => {
    const closed = vi.fn()
    const guest = fakeGuestView()
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', notice: { text: 'Starting...' }, closed })
    host.setGuest({ id: AGENT, title: 'AI agent', view: guest.view, frame: { name: 'Helper', site: 'agent.example' } })
    expect(closed).toHaveBeenCalledTimes(1)
    expect(win.children).toContain(guest.view)
    expect(host.view()).toBe(AGENT)
  })

  it('is replaced by words when the page of the agent ends, with the entry still the panel\'s view', () => {
    const closed = vi.fn()
    const guest = fakeGuestView()
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: guest.view, frame: { name: 'Helper', site: 'agent.example' }, closed })
    host.setGuest({ id: AGENT, title: 'AI agent', notice: { text: 'Helper was stopped.' } })
    expect(closed).toHaveBeenCalledTimes(1)
    expect(win.children).not.toContain(guest.view)
    expect(host.view()).toBe(AGENT)
    expect(host.guestSummary()?.notice?.text).toBe('Helper was stopped.')
  })
})
