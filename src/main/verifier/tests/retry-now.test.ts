// What an answer to the system's proxy, or a page that loads while one asks, sets going at once.

import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  asks: [] as Array<(asks: boolean) => void>,
  given: [] as Array<() => void>,
  changed: [] as Array<() => void>,
  signIns: { pageLoading: vi.fn((_byPerson: boolean) => false), proxyMoved: vi.fn() },
  byPerson: true,
  tab: { isDestroyed: () => false, isLoading: () => false, reload: vi.fn() }
}))
vi.mock('../../auth/proxy-sign-in-state.js', () => ({
  onProxyAsks: (listener: (asks: boolean) => void) => { state.asks.push(listener) },
  onProxySignedIn: (listener: () => void) => { state.given.push(listener) },
  onProxyAnswersChanged: (listener: () => void) => { state.changed.push(listener) },
  proxySignIns: state.signIns
}))
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => id === 7 ? state.tab : undefined } }))
vi.mock('../../auth/person-opened.js', () => ({ openedByPerson: () => state.byPerson }))

const { announceNetworkReturn } = await import('../ethereum-signals.js')
const { pageAsked, retryWhenPossible } = await import('../retry-now.js')
const { waitingPages } = await import('../waiting-pages.js')
const { noteSystemPass } = await import('../../route/system-ways.js')

const host = { send: vi.fn() }
const renewal = { networkReturned: vi.fn(), proxyAnswers: vi.fn() }
const node = { reconsider: vi.fn(), signInsChanged: vi.fn() }
retryWhenPossible({ host, renewal, nodes: [node] })
const { tab } = state

/** What was set going since the last look. */
function set (): Record<string, number | unknown[]> {
  const seen = { host: host.send.mock.calls.flat(), renewed: renewal.proxyAnswers.mock.calls.length, returned: renewal.networkReturned.mock.calls.length, node: node.reconsider.mock.calls.length, reload: tab.reload.mock.calls.length }
  vi.clearAllMocks()
  return seen
}
const NOTHING = { host: [], renewed: 0, returned: 0, node: 0, reload: 0 }

describe('trying again at once', () => {
  it('happens when the person signed in: the checkpoint with no wait, the light client, the nodes, and the tab left at the page that said so', () => {
    pageAsked(7)
    waitingPages.committed(tab as never, 'https://site.eth/', 503)
    set()
    state.given[0]?.()
    expect(set()).toEqual({ host: [{ type: 'network-back' }], renewed: 1, returned: 0, node: 1, reload: 1 })
  })

  it('happens as a page loads only when a proxy went unanswered, and says whether the person opened it', () => {
    pageAsked(7)
    expect(set()).toEqual(NOTHING)
    state.signIns.pageLoading.mockReturnValueOnce(true)
    state.byPerson = false
    pageAsked(7)
    expect(state.signIns.pageLoading).toHaveBeenLastCalledWith(false)
    expect(set()).toEqual({ ...NOTHING, host: [{ type: 'network-back' }], renewed: 1, node: 1 })
  })

  it('leaves the wait after a failure to the servers when only the network came back', () => {
    announceNetworkReturn()
    expect(set()).toEqual({ ...NOTHING, host: [{ type: 'network-back' }], returned: 1 })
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
    vi.clearAllMocks()
  })

  it('tells the host whether a proxy asks, and the nodes that the answers changed', () => {
    state.asks[0]?.(true)
    expect(set()).toEqual({ ...NOTHING, host: [{ type: 'proxy-asks', asks: true }] })
    state.changed[0]?.()
    expect(node.signInsChanged).toHaveBeenCalledOnce()
  })
})
