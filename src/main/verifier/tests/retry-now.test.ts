// What an answer to the system's proxy, or a page that loads while one asks, sets going at once.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

const state = vi.hoisted(() => ({
  asks: [] as Array<(asks: boolean) => void>,
  given: [] as Array<() => void>,
  signIns: { pageLoading: vi.fn((_byPerson: boolean) => false), proxyMoved: vi.fn() },
  byPerson: true,
  tab: { isDestroyed: () => false, isLoading: () => false, reload: vi.fn() }
}))
vi.mock('../../auth/proxy-sign-in-state.js', () => ({
  onProxyAsks: (listener: (asks: boolean) => void) => { state.asks.push(listener) },
  onProxySignedIn: (listener: () => void) => { state.given.push(listener) },
  proxySignIns: state.signIns
}))
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => id === 7 ? state.tab : undefined } }))
vi.mock('../../auth/person-opened.js', () => ({ openedByPerson: () => state.byPerson }))

const { pageAsked, retryWhenPossible } = await import('../retry-now.js')
const { waitingPages } = await import('../waiting-pages.js')
const { announceNodeUp } = await import('../node-signals.js')
const { proxySignInsGiven } = await import('../../integration-host/pages-asked.js')
const { noteSystemPass } = await import('../../route/system-ways.js')

const host = { send: vi.fn() }
retryWhenPossible({ host })
const { tab } = state

/** What was set going since the last look. */
let counted = 0
function set (): Record<string, number | unknown[]> {
  const seen = { host: host.send.mock.calls.flat(), told: proxySignInsGiven() - counted, reload: tab.reload.mock.calls.length }
  counted = proxySignInsGiven()
  vi.clearAllMocks()
  return seen
}
const NOTHING = { host: [], told: 0, reload: 0 }

// The verifier serves a `.eth` name while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

describe('trying again at once', () => {
  it('happens when the person signed in: the light client\'s page is told, and the tab left at the page that said so loads again', () => {
    pageAsked(7)
    waitingPages.committed(tab as never, 'https://site.eth/', 503)
    set()
    state.given[0]?.()
    expect(set()).toEqual({ host: [], told: 1, reload: 1 })
  })

  it('happens when a node that was starting is up: the tab left at a failure since loads again, and nothing is said of a proxy', () => {
    const since = Date.now()
    pageAsked(7)
    waitingPages.committed(tab as never, 'https://site.eth/', 502)
    set()
    announceNodeUp(since)
    expect(set()).toEqual({ host: [], told: 0, reload: 1 })
  })

  it('happens as a page loads only when a proxy went unanswered, and says whether the person opened it', () => {
    pageAsked(7)
    expect(set()).toEqual(NOTHING)
    state.signIns.pageLoading.mockReturnValueOnce(true)
    state.byPerson = false
    pageAsked(7)
    expect(state.signIns.pageLoading).toHaveBeenLastCalledWith(false)
    expect(set()).toEqual({ ...NOTHING, told: 1 })
  })
})

describe('what is passed on', () => {
  it('ends the questions of a proxy the system left, and not those of one whose settings were only read', () => {
    noteSystemPass({ status: { source: 'windows', mode: 'unknown', state: 'system', reason: 'starting' }, answers: ['PROXY a.test:1', 'PROXY a.test:1'], revision: 1 })
    expect(state.signIns.proxyMoved).toHaveBeenCalledTimes(1)
    noteSystemPass({ status: { source: 'windows', mode: 'manual', state: 'mirrored', reason: 'copied' }, answers: ['PROXY a.test:1', 'PROXY a.test:1'], revision: 2 })
    expect(state.signIns.proxyMoved).toHaveBeenCalledTimes(1)
    noteSystemPass({ status: { source: 'windows', mode: 'none', state: 'system', reason: 'no-proxy' }, answers: ['DIRECT', 'DIRECT'], revision: 3 })
    expect(state.signIns.proxyMoved).toHaveBeenCalledTimes(2)
    set()
  })

  it('tells the host whether a proxy asks', () => {
    state.asks[0]?.(true)
    expect(set()).toEqual({ ...NOTHING, host: [{ type: 'proxy-asks', asks: true }] })
  })
})
