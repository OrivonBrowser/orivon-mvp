import { describe, expect, it, vi } from 'vitest'
import type { NetworksSource } from '../../networks/networks-source.js'
import type { NetworksView } from '../../networks/networks-view.js'

// The popup's own channel: the view and the switch reach the one source, only from the popup's own frame at the
// address it was created at, and nothing is pushed once the cleanup has run.

const handlers = new Map<string, (event: unknown, command: unknown) => unknown>()

const { registerNetworksIpc, REFRESH_MS, PUSH_GAP_MS } = await import('../networks-ipc.js')
const { NETWORKS_CHANGED_CHANNEL, NETWORKS_COMMAND_CHANNEL } = await import('../../channels.js')

const PANEL_URL = 'app://orivon/networks/index.html'
const PANEL_FRAME = { url: PANEL_URL }
const OTHER_FRAME = { url: PANEL_URL }
const VIEW: NetworksView = { cards: [], integrations: [], dot: 'none' }

function panelContents (send = vi.fn(), destroyed = false): import('electron').WebContents {
  return { mainFrame: PANEL_FRAME, isDestroyed: () => destroyed, send, ipc: { handle: (channel: string, fn: (event: unknown, command: unknown) => unknown) => { handlers.set(channel, fn) } } } as unknown as import('electron').WebContents
}

function fakeSource (overrides: Partial<NetworksSource> = {}): NetworksSource {
  return { view: vi.fn(() => VIEW), dot: vi.fn(() => 'none' as const), setSwitch: vi.fn(() => true), states: vi.fn(() => []), reportPath: vi.fn(() => undefined), onChange: vi.fn(() => () => {}), ...overrides }
}

const noTimers = { every: () => () => {}, after: () => () => {}, now: () => 0 }

/** A clock and a one-shot timer a test moves by hand. */
function handClock () {
  let time = 1_000
  const waiting: Array<{ at: number, run: () => void, stop: ReturnType<typeof vi.fn> }> = []
  return {
    timers: {
      every: () => () => {},
      now: () => time,
      after: (callback: () => void, ms: number) => {
        const entry = { at: time + ms, run: callback, stop: vi.fn(() => { waiting.splice(waiting.indexOf(entry), 1) }) }
        waiting.push(entry)
        return entry.stop
      }
    },
    advance (ms: number): void {
      time += ms
      for (const entry of [...waiting]) if (entry.at <= time) { waiting.splice(waiting.indexOf(entry), 1); entry.run() }
    },
    waiting: () => waiting.length
  }
}

function dispatch (command: unknown, senderFrame: unknown = PANEL_FRAME): unknown {
  const fn = handlers.get(NETWORKS_COMMAND_CHANNEL)
  if (fn === undefined) throw new Error('registerNetworksIpc did not register a handler')
  return fn({ senderFrame }, command)
}

describe('registerNetworksIpc', () => {
  it('answers view with the cards, and setSwitch by moving the switch and saying whether it moved', async () => {
    const source = fakeSource()
    registerNetworksIpc(panelContents(), PANEL_URL, source, () => {}, () => {}, () => {}, noTimers)
    expect(await dispatch({ type: 'view' })).toEqual(VIEW)
    expect(await dispatch({ type: 'setSwitch', id: 'ipfs', on: false })).toBe(true)
    expect(source.setSwitch).toHaveBeenCalledWith('ipfs', false)
  })

  it('refuses every command from a frame that is not the popup\'s own, and from a null frame', async () => {
    const source = fakeSource()
    registerNetworksIpc(panelContents(), PANEL_URL, source, () => {}, () => {}, () => {}, noTimers)
    for (const frame of [OTHER_FRAME, null]) {
      expect(await dispatch({ type: 'view' }, frame)).toBeUndefined()
      expect(await dispatch({ type: 'setSwitch', id: 'ipfs', on: false }, frame)).toBeUndefined()
    }
    expect(source.view).not.toHaveBeenCalled()
    expect(source.setSwitch).not.toHaveBeenCalled()
  })

  it('refuses a command from the popup\'s own frame once its committed URL is no longer the popup\'s', async () => {
    const source = fakeSource()
    registerNetworksIpc(panelContents(), PANEL_URL, source, () => {}, () => {}, () => {}, noTimers)
    PANEL_FRAME.url = 'https://attacker.example/'
    try {
      expect(await dispatch({ type: 'setSwitch', id: 'nym', on: false })).toBeUndefined()
      expect(source.setSwitch).not.toHaveBeenCalled()
    } finally {
      PANEL_FRAME.url = PANEL_URL
    }
  })

  it('opens the Integrations page after the reply, and only for the popup itself', async () => {
    const open = vi.fn()
    registerNetworksIpc(panelContents(), PANEL_URL, fakeSource(), () => {}, () => {}, () => {}, noTimers, open)
    await dispatch({ type: 'openIntegrations' })
    expect(open).not.toHaveBeenCalled()
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(open).toHaveBeenCalledTimes(1)
    await dispatch({ type: 'openIntegrations' }, OTHER_FRAME)
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('hands Review and Remove on a card to main by the row id, after the reply, and only from the popup itself', async () => {
    const act = vi.fn()
    registerNetworksIpc(panelContents(), PANEL_URL, fakeSource(), () => {}, () => {}, () => {}, noTimers, () => {}, act)
    await dispatch({ type: 'integrationAction', id: 'https://site.example#node', action: 'review' })
    expect(act).not.toHaveBeenCalled()
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(act.mock.calls).toEqual([['https://site.example#node', 'review']])
    await dispatch({ type: 'integrationAction', id: 'https://site.example#node', action: 'remove' }, OTHER_FRAME)
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(act).toHaveBeenCalledTimes(1)
  })

  it('does not hand over an action it does not know, an id that is not text, or one that is too long', async () => {
    const act = vi.fn()
    registerNetworksIpc(panelContents(), PANEL_URL, fakeSource(), () => {}, () => {}, () => {}, noTimers, () => {}, act)
    await dispatch({ type: 'integrationAction', id: 'https://site.example#node', action: 'delete-everything' })
    await dispatch({ type: 'integrationAction', id: 42, action: 'review' })
    await dispatch({ type: 'integrationAction', id: 'x'.repeat(5000), action: 'review' })
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(act).not.toHaveBeenCalled()
  })

  it('resizes only to a finite height', async () => {
    const heights = vi.fn()
    registerNetworksIpc(panelContents(), PANEL_URL, fakeSource(), heights, () => {}, () => {}, noTimers)
    await dispatch({ type: 'contentHeight', height: 300 })
    await dispatch({ type: 'contentHeight', height: Number.NaN })
    await dispatch({ type: 'contentHeight', height: Number.POSITIVE_INFINITY })
    expect(heights.mock.calls).toEqual([[300]])
  })

  it('asks the popup to close after the reply has gone, and only for the popup itself', async () => {
    const close = vi.fn()
    registerNetworksIpc(panelContents(), PANEL_URL, fakeSource(), () => {}, close, () => {}, noTimers)
    await dispatch({ type: 'close' })
    expect(close).not.toHaveBeenCalled()
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(close).toHaveBeenCalledTimes(1)
    await dispatch({ type: 'close' }, OTHER_FRAME)
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(close).toHaveBeenCalledTimes(1)
  })
})

describe('"Report this problem" on a card', () => {
  const flush = async (): Promise<void> => { await new Promise((resolve) => { setImmediate(resolve) }) }

  it('opens the report at the path main holds for the card, closes the popup once the reply is gone, and answers nothing', async () => {
    const open = vi.fn()
    const close = vi.fn()
    const source = fakeSource({ reportPath: vi.fn((id: unknown) => id === 'ipfs' ? '/problem/0123456789abcdef' : undefined) })
    registerNetworksIpc(panelContents(), PANEL_URL, source, () => {}, close, open, noTimers)
    expect(await dispatch({ type: 'reportProblem', id: 'ipfs' })).toBeUndefined()
    expect(open.mock.calls).toEqual([['/problem/0123456789abcdef']])
    expect(close).not.toHaveBeenCalled()
    await flush()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('passes the row id of an integration to the source as it stands, which opens a report only for one it noted', async () => {
    const open = vi.fn()
    const row = 'https://relay.example#node'
    const source = fakeSource({ reportPath: vi.fn((id: unknown) => id === row ? '/problem/0123456789abcdef' : undefined) })
    registerNetworksIpc(panelContents(), PANEL_URL, source, () => {}, () => {}, open, noTimers)
    await dispatch({ type: 'reportProblem', id: 'https://other.example#node' })
    await dispatch({ type: 'reportProblem', id: row })
    expect(source.reportPath).toHaveBeenCalledWith(row)
    expect(open.mock.calls).toEqual([['/problem/0123456789abcdef']])
  })

  it('reads only the card\'s name: a note id, or a path, the page sends along is not used', async () => {
    const open = vi.fn()
    const asked: unknown[] = []
    const source = fakeSource({ reportPath: (id: unknown) => { asked.push(id); return '/problem/0123456789abcdef' } })
    registerNetworksIpc(panelContents(), PANEL_URL, source, () => {}, () => {}, open, noTimers)
    await dispatch({ type: 'reportProblem', id: 'ipfs', problemId: 'ffffffffffffffff', path: '/problem/ffffffffffffffff' })
    expect(asked).toEqual(['ipfs'])
    expect(open.mock.calls).toEqual([['/problem/0123456789abcdef']])
  })

  it('opens nothing and keeps the popup for what is not a card', async () => {
    const open = vi.fn()
    const close = vi.fn()
    registerNetworksIpc(panelContents(), PANEL_URL, fakeSource(), () => {}, close, open, noTimers)
    for (const id of ['0123456789abcdef', 7, undefined, null]) await dispatch({ type: 'reportProblem', id })
    await dispatch({ type: 'reportProblem' })
    await flush()
    expect(open).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('is refused from a frame that is not the popup\'s own', async () => {
    const open = vi.fn()
    const source = fakeSource({ reportPath: vi.fn(() => '/problem/0123456789abcdef') })
    registerNetworksIpc(panelContents(), PANEL_URL, source, () => {}, () => {}, open, noTimers)
    for (const frame of [OTHER_FRAME, null]) await dispatch({ type: 'reportProblem', id: 'ipfs' }, frame)
    expect(source.reportPath).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })
})

describe('what is pushed while the popup is open', () => {
  it('sends the cards on every change and every two seconds, and nothing after the cleanup', () => {
    const send = vi.fn()
    let change: (() => void) | undefined
    let tick: (() => void) | undefined
    let period = 0
    const stops = { listener: vi.fn(), timer: vi.fn() }
    const cleanup = registerNetworksIpc(panelContents(send), PANEL_URL, fakeSource({ onChange: (listener) => { change = listener; return stops.listener } }), () => {}, () => {}, () => {}, { ...noTimers, every: (callback, ms) => { tick = callback; period = ms; return stops.timer } })
    expect(period).toBe(REFRESH_MS)
    change?.()
    tick?.()
    expect(send.mock.calls).toEqual([[NETWORKS_CHANGED_CHANNEL, VIEW], [NETWORKS_CHANGED_CHANNEL, VIEW]])
    cleanup()
    expect(stops.listener).toHaveBeenCalledTimes(1)
    expect(stops.timer).toHaveBeenCalledTimes(1)
  })

  it('coalesces a burst of changes into one push now and one when the gap is over', () => {
    const send = vi.fn()
    const clock = handClock()
    let change: (() => void) | undefined
    registerNetworksIpc(panelContents(send), PANEL_URL, fakeSource({ onChange: (listener) => { change = listener; return () => {} } }), () => {}, () => {}, () => {}, clock.timers)
    for (let index = 0; index < 20; index += 1) change?.()
    expect(send).toHaveBeenCalledTimes(1)
    clock.advance(PUSH_GAP_MS - 1)
    expect(send).toHaveBeenCalledTimes(1)
    clock.advance(1)
    expect(send).toHaveBeenCalledTimes(2)
    expect(clock.waiting()).toBe(0)
    clock.advance(10 * PUSH_GAP_MS)
    change?.()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('drops a push still waiting when the popup goes', () => {
    const send = vi.fn()
    const clock = handClock()
    let change: (() => void) | undefined
    const cleanup = registerNetworksIpc(panelContents(send), PANEL_URL, fakeSource({ onChange: (listener) => { change = listener; return () => {} } }), () => {}, () => {}, () => {}, clock.timers)
    change?.()
    change?.()
    expect(clock.waiting()).toBe(1)
    cleanup()
    expect(clock.waiting()).toBe(0)
    clock.advance(PUSH_GAP_MS)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends nothing to a popup that is already destroyed', () => {
    const send = vi.fn()
    let tick: (() => void) | undefined
    registerNetworksIpc(panelContents(send, true), PANEL_URL, fakeSource(), () => {}, () => {}, () => {}, { ...noTimers, every: (callback) => { tick = callback; return () => {} } })
    tick?.()
    expect(send).not.toHaveBeenCalled()
  })
})
