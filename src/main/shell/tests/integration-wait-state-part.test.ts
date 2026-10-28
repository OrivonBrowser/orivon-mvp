import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCallTracker } from '../../standards/call-tracker.js'
import type { CallTracker } from '../../standards/call-tracker.js'
import { callsServing, createIntegrationWaitPart, SHOW_AFTER_MS } from '../state/integration-wait.js'
import type { TabsSnapshot } from '../tab-types.js'
import type { WindowContext } from '../window-context.js'

const SITE = 'https://shop.example'
const ETH_NODE = 'your Ethereum node'
const SCORE = 'your Web3 Score provider'

let clock = 0
let tracker: CallTracker

beforeEach(() => {
  vi.useFakeTimers()
  clock = 10_000
  tracker = createCallTracker({ now: () => clock })
})
afterEach(() => { vi.useRealTimers() })

/** Moves the clock and the timers together. */
function pass (ms: number): void {
  clock += ms
  vi.advanceTimersByTime(ms)
}

function context (page: { url: string, pending?: string } | null): WindowContext {
  return {
    window: {
      tabs: {
        liveWebContents: () => page === null ? undefined : { getURL: () => page.url },
        record: () => page?.pending === undefined ? {} : { inflightUrl: page.pending }
      }
    },
    services: { callWaits: tracker }
  } as unknown as WindowContext
}

const active: TabsSnapshot = { tabs: [], activeTabId: 't1' }

function shown (page: { url: string, pending?: string } | null, part = createIntegrationWaitPart({ now: () => clock })): { text: string } | null {
  return (part.read(context(page), active) as { integrationWait: { text: string } | null }).integrationWait
}

describe('the integration wait the chrome shows', () => {
  it('says nothing until a call has waited half a second, then names who is asked', () => {
    tracker.start({ caller: SITE, code: 'ETH_NET_0_1_READONLY', waitWords: ETH_NODE })
    expect(shown({ url: `${SITE}/` })).toBeNull()
    pass(SHOW_AFTER_MS - 1)
    expect(shown({ url: `${SITE}/` })).toBeNull()
    pass(1)
    expect(shown({ url: `${SITE}/` })).toEqual({ text: 'Asking your Ethereum node...' })
  })

  it('names the oldest call when several serve the page', () => {
    tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    pass(300)
    tracker.start({ caller: SITE, code: 'ETH_NET_0_1_READONLY', waitWords: ETH_NODE })
    pass(300)
    expect(shown({ url: `${SITE}/` })).toEqual({ text: 'Asking your Web3 Score provider...' })
  })

  it('goes when the oldest call settles, and the next one shows once it is old enough', () => {
    const first = tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    pass(200)
    tracker.start({ caller: SITE, code: 'ETH_NET_0_1_READONLY', waitWords: ETH_NODE })
    pass(400)
    expect(shown({ url: `${SITE}/` })?.text).toBe('Asking your Web3 Score provider...')
    first.end()
    expect(shown({ url: `${SITE}/` })).toBeNull()
    pass(100)
    expect(shown({ url: `${SITE}/` })?.text).toBe('Asking your Ethereum node...')
  })

  it('goes when the call ends, and is idempotent when it ends twice', () => {
    const call = tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    pass(SHOW_AFTER_MS)
    expect(shown({ url: `${SITE}/` })).not.toBeNull()
    call.end()
    call.end()
    expect(shown({ url: `${SITE}/` })).toBeNull()
  })

  it('is null with no tab in front', () => {
    tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    pass(SHOW_AFTER_MS)
    const part = createIntegrationWaitPart({ now: () => clock })
    expect(part.read(context(null), active)).toEqual({ integrationWait: null })
    expect(part.read(context({ url: `${SITE}/` }), { tabs: [], activeTabId: null })).toEqual({ integrationWait: null })
  })
})

describe('which calls serve the page in front', () => {
  const calls = (...list: Array<{ caller: string, onBehalfOf?: string }>): ReturnType<CallTracker['list']> => {
    for (const call of list) tracker.start({ ...call, code: 'ETH_NET_0_1_READONLY', waitWords: ETH_NODE })
    return tracker.list()
  }

  it('takes a call its site makes, and one made on its behalf', () => {
    const list = calls({ caller: SITE }, { caller: 'internal:browser', onBehalfOf: SITE }, { caller: 'https://other.example' }, { caller: 'internal:browser', onBehalfOf: 'https://other.example' })
    expect(callsServing(list, { committed: `${SITE}/cart?x=1`, pending: undefined }).map((call) => call.id)).toEqual([1, 2])
  })

  it('takes the load of the name the page shows', () => {
    const list = calls({ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth' }, { caller: 'internal:verifier', onBehalfOf: 'load of other.eth' })
    expect(callsServing(list, { committed: 'https://bisq.eth/', pending: undefined }).map((call) => call.id)).toEqual([1])
  })

  it('takes the load of the name a navigation has started toward, while the old page is still shown', () => {
    const list = calls({ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth' }, { caller: 'internal:verifier', onBehalfOf: 'load of other.eth' })
    expect(callsServing(list, { committed: `${SITE}/`, pending: 'https://bisq.eth/' }).map((call) => call.id)).toEqual([1])
    expect(callsServing(list, { committed: `${SITE}/`, pending: undefined })).toEqual([])
  })

  it('reads a name by its host alone: case, a trailing dot, a port and a path do not change it', () => {
    const list = calls({ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth' })
    for (const url of ['https://BISQ.eth./a/b', 'http://bisq.eth:8080/', 'https://user@bisq.eth/#x']) {
      expect(callsServing(list, { committed: undefined, pending: url }).length, url).toBe(1)
    }
  })

  it('does not take a name that only ends the same way, or only starts with it', () => {
    const list = calls({ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth' })
    for (const url of ['https://notbisq.eth/', 'https://bisq.eth.example/', 'https://sub.bisq.eth/']) {
      expect(callsServing(list, { committed: url, pending: undefined }).length, url).toBe(0)
    }
  })

  it('takes nothing for a page that is no website, whatever the tracker holds', () => {
    const list = calls({ caller: SITE }, { caller: 'internal:browser', onBehalfOf: 'load of ' }, { caller: 'internal:verifier', onBehalfOf: 'load of settings' })
    for (const url of ['about:blank', 'orivon://settings/', 'not a url', '']) {
      expect(callsServing(list, { committed: url, pending: undefined }), url).toEqual([])
    }
    expect(callsServing(list, { committed: undefined, pending: undefined })).toEqual([])
  })

  it('does not take an integration of the page\'s site as the site itself', () => {
    const list = calls({ caller: `integration:${SITE}#panel` })
    expect(callsServing(list, { committed: `${SITE}/`, pending: undefined })).toEqual([])
  })
})

describe('the integration wait on a name that loads slowly', () => {
  it('shows on the tab that asked or whose load waits, and goes when the answer comes', () => {
    const call = tracker.recordExternal({ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth', code: 'ETH_NET_0_1_READONLY', waitWords: ETH_NODE })
    pass(SHOW_AFTER_MS)
    expect(shown({ url: 'about:blank', pending: 'https://bisq.eth/' })).toEqual({ text: 'Asking your Ethereum node...' })
    expect(shown({ url: 'https://other.eth/' }), 'another tab of the window').toBeNull()
    call.end()
    expect(shown({ url: 'https://bisq.eth/' })).toBeNull()
  })
})

describe('what the integration wait watches', () => {
  function watched (): { push: ReturnType<typeof vi.fn>, stop: () => void } {
    const push = vi.fn()
    const stop = createIntegrationWaitPart({ now: () => clock }).watch?.(context({ url: `${SITE}/` }), push) ?? (() => {})
    return { push, stop }
  }

  it('pushes when a call has waited long enough to show, and again when it settles', () => {
    const { push } = watched()
    const call = tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    expect(push).not.toHaveBeenCalled()
    pass(SHOW_AFTER_MS - 1)
    expect(push).not.toHaveBeenCalled()
    pass(1)
    expect(push).toHaveBeenCalledTimes(1)
    call.end()
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('never pushes for a call that settles before it would show', () => {
    const { push } = watched()
    for (let round = 0; round < 3; round += 1) {
      const call = tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
      pass(SHOW_AFTER_MS - 100)
      call.end()
      pass(SHOW_AFTER_MS)
    }
    expect(push).not.toHaveBeenCalled()
  })

  it('pushes once for each wait that becomes visible, however many calls start meanwhile', () => {
    const { push } = watched()
    tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    pass(100)
    tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    pass(SHOW_AFTER_MS - 100)
    expect(push).toHaveBeenCalledTimes(1)
    pass(100)
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('hears a wait recorded from outside the router', () => {
    const { push } = watched()
    tracker.recordExternal({ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth', code: 'ETH_NET_0_1_READONLY', waitWords: ETH_NODE })
    pass(SHOW_AFTER_MS)
    expect(push).toHaveBeenCalledTimes(1)
  })

  it('stops listening and leaves no timer when the window closes', () => {
    const { push, stop } = watched()
    tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    stop()
    expect(vi.getTimerCount()).toBe(0)
    pass(SHOW_AFTER_MS * 2)
    tracker.start({ caller: SITE, code: 'WEB3_SCORE_0_1', waitWords: SCORE })
    expect(push).not.toHaveBeenCalled()
  })
})
