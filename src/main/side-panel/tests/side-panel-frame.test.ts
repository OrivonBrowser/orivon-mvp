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

describe('a guest whose frame offers modes', () => {
  const modes = (current: string) => ({
    current,
    options: [{ id: 'manual', label: 'Manual', line: 'Asks.' }, { id: 'auto', label: 'Auto', line: 'Asks nothing.', loose: true as const }]
  })
  const frameWith = (current: string) => ({ name: 'Helper', site: 'agent.example', modes: modes(current) })

  it('hands the page the modes with the frame, and lists the ids a request may name', () => {
    host.open(AGENT)
    expect(host.offeredModes()).toEqual([])
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: frameWith('manual') })
    expect(host.guestSummary()?.frame?.modes).toEqual(modes('manual'))
    expect(host.offeredModes()).toEqual(['manual', 'auto'])
  })

  it('offers no mode for a guest whose frame has none, one that has only words, and one that is gone', () => {
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: { name: 'Helper', site: 'agent.example' } })
    expect(host.offeredModes()).toEqual([])
    host.setGuest({ id: AGENT, title: 'AI agent', notice: { text: 'Stopped.' } })
    expect(host.offeredModes()).toEqual([])
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: frameWith('manual') })
    host.close()
    expect(host.offeredModes()).toEqual([])
  })

  it('runs the guest\'s pick for an id the frame offers, and for no other', () => {
    const pickMode = vi.fn()
    host.guestMode('auto')
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: frameWith('manual'), pickMode })
    host.guestMode('auto')
    expect(pickMode).toHaveBeenCalledTimes(1)
    expect(pickMode).toHaveBeenLastCalledWith('auto')
    for (const mode of ['plan', 'Auto', '', 'constructor']) host.guestMode(mode)
    expect(pickMode).toHaveBeenCalledTimes(1)
  })

  it('does nothing for a guest with a frame and no way to pick, and for one with no frame', () => {
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: frameWith('manual') })
    expect(() => { host.guestMode('auto') }).not.toThrow()
    const pickMode = vi.fn()
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: { name: 'Helper', site: 'agent.example' }, pickMode })
    host.guestMode('auto')
    expect(pickMode).not.toHaveBeenCalled()
  })

  it('contains a pick that throws, so the panel stays usable', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: frameWith('manual'), pickMode: () => { throw new Error('broken') } })
    expect(() => { host.guestMode('auto') }).not.toThrow()
    error.mockRestore()
  })

  it('redraws only the frame when the mode changes, with the view where it was and nothing laid out again', () => {
    const guest = fakeGuestView()
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: guest.view, frame: frameWith('manual') })
    const bounds = guest.bounds.length
    win.sent.length = 0
    win.relayout.mockClear()
    host.updateFrame(AGENT, frameWith('auto'))
    expect(host.guestSummary()?.frame?.modes?.current).toBe('auto')
    expect(win.sent).toEqual([{ type: 'view', view: AGENT, guest: { id: AGENT, title: 'AI agent', frame: frameWith('auto'), full: false } }])
    expect(win.children).toContain(guest.view)
    expect(guest.bounds).toHaveLength(bounds)
    expect(win.relayout).not.toHaveBeenCalled()
    host.guestMode('manual')
  })

  it('keeps the guest\'s own callbacks through a redraw of its frame', () => {
    const pickMode = vi.fn()
    const stop = vi.fn()
    host.open(AGENT)
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: frameWith('manual'), pickMode, stop })
    host.updateFrame(AGENT, frameWith('auto'))
    host.guestMode('manual')
    host.guestAction('stop')
    expect(pickMode).toHaveBeenCalledWith('manual')
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('draws no frame for a guest that is not the one shown, has no frame or is gone', () => {
    host.open(AGENT)
    win.sent.length = 0
    host.updateFrame(AGENT, frameWith('auto'))
    host.setGuest({ id: AGENT, title: 'AI agent', notice: { text: 'Stopped.' } })
    win.sent.length = 0
    host.updateFrame(AGENT, frameWith('auto'))
    host.setGuest({ id: AGENT, title: 'AI agent', view: fakeGuestView().view, frame: frameWith('manual') })
    win.sent.length = 0
    host.updateFrame('ai:other', frameWith('auto'))
    expect(win.sent).toEqual([])
    expect(host.guestSummary()?.frame?.modes?.current).toBe('manual')
  })
})
