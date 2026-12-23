import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browserTunnelTabs, choiceShowing, createOpenedThrough, kindShowing, noteTabVisit, tabChoiceCounts, tabsWithChoice, tunnelOfAsking } from '../tab-tunnel-facts.js'
import { setSiteRoutes } from '../../route/site-routes.js'

const SITE = 'https://news.example'
const error = vi.spyOn(console, 'error').mockImplementation(() => {})

function visit (over: Record<string, unknown>): never {
  return { partition: undefined, ...over } as never
}

beforeEach(() => { setSiteRoutes({ profileFor: () => undefined }) })
afterEach(() => {
  setSiteRoutes(undefined)
  vi.clearAllMocks()
})

describe('the storage a tab with a choice leaves in a profile', () => {
  it('is recorded for the website the tab committed, in the profile the tab is in', () => {
    const keep = vi.fn()
    setSiteRoutes({ profileFor: () => undefined, keepApart: keep })
    noteTabVisit(visit({ tunnelChoice: 'socks5', partition: 'persist:proxy-profile' }), `${SITE}/a?b=1`)
    expect(keep).toHaveBeenCalledWith(SITE, 'socks5')
  })

  it('is nothing for an origin the profile keeps in its memory twin: it is gone at restart and has no storage on disk to remove', () => {
    const keep = vi.fn()
    setSiteRoutes({ profileFor: () => undefined, keepApart: keep })
    noteTabVisit(visit({ tunnelChoice: 'nym', partition: 'tunnel-profile-memory' }), 'http://news.example/')
    expect(keep).not.toHaveBeenCalled()
  })

  it('does not throw when the record cannot be saved, and says so without the address', () => {
    const keep = vi.fn(() => { throw new Error('The choice could not be saved.') })
    setSiteRoutes({ profileFor: () => undefined, keepApart: keep })
    expect(() => { noteTabVisit(visit({ tunnelChoice: 'nym', partition: 'persist:tunnel-profile' }), 'https://secret.example/private?token=1') }).not.toThrow()
    expect(keep).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledTimes(1)
    for (const call of error.mock.calls) expect(call.map(String).join(' ')).not.toMatch(/secret|token|https?:/)
  })

  it('is nothing for a tab with no choice, whose websites are recorded by the switch that put them there', () => {
    const keep = vi.fn()
    setSiteRoutes({ profileFor: () => undefined, keepApart: keep })
    noteTabVisit(visit({ partition: 'persist:proxy-profile' }), `${SITE}/`)
    expect(keep).not.toHaveBeenCalled()
  })

  it('is nothing for a page outside a profile: this computer, a shell page, an app\'s own session', () => {
    const keep = vi.fn()
    setSiteRoutes({ profileFor: () => undefined, keepApart: keep })
    noteTabVisit(visit({ tunnelChoice: 'nym', partition: undefined }), 'http://127.0.0.1:8080/')
    noteTabVisit(visit({ tunnelChoice: 'nym', partition: 'persist:app-abc' }), `${SITE}/`)
    noteTabVisit(visit({ tunnelChoice: 'nym', partition: 'persist:tunnel-profile' }), 'about:blank')
    expect(keep).not.toHaveBeenCalled()
  })
})

describe('what the routes ask of the tabs', () => {
  const shown = (choice: 'nym' | 'socks5' | 'direct' | undefined, url: string, inflightUrl?: string) => ({ choice, url, inflightUrl })

  it('names the tunnel of a tab with a tunnel choice that shows the website, or is loading it', () => {
    expect(kindShowing([shown('nym', `${SITE}/a`)], SITE)).toBe('nym')
    expect(kindShowing([shown('socks5', 'https://other.example/', `${SITE}/b`)], SITE)).toBe('socks5')
  })

  it('names nothing for a direct tab, a tab with no choice and a tab on another website', () => {
    expect(kindShowing([shown('direct', `${SITE}/a`), shown(undefined, `${SITE}/a`), shown('nym', 'https://other.example/')], SITE)).toBeUndefined()
    expect(kindShowing([], SITE)).toBeUndefined()
  })

  it('names the first tab that shows it when two tabs have different choices', () => {
    expect(kindShowing([shown('socks5', `${SITE}/a`), shown('nym', `${SITE}/b`)], SITE)).toBe('socks5')
  })

  it('names nothing for an installed app, which keeps its own route whatever the tab shows it in', () => {
    const tabs = [shown('nym', `${SITE}/a`)]
    expect(kindShowing(tabs, SITE, (origin) => origin === SITE)).toBeUndefined()
    expect(kindShowing(tabs, SITE, (origin) => origin === 'https://app.example')).toBe('nym')
  })

  it('names the choice of a tab that shows the website, a direct one too, and a tunnel before direct when two tabs differ', () => {
    expect(choiceShowing([shown('direct', `${SITE}/a`)], SITE)).toBe('direct')
    expect(choiceShowing([shown('nym', 'https://other.example/', `${SITE}/b`)], SITE)).toBe('nym')
    expect(choiceShowing([shown('direct', `${SITE}/a`), shown('socks5', `${SITE}/b`)], SITE)).toBe('socks5')
    expect(choiceShowing([shown('socks5', `${SITE}/a`), shown('nym', `${SITE}/b`)], SITE)).toBe('socks5')
  })

  it('names no choice for a tab with none, a tab on another website, and an installed app', () => {
    expect(choiceShowing([shown(undefined, `${SITE}/a`), shown('nym', 'https://other.example/')], SITE)).toBeUndefined()
    expect(choiceShowing([], SITE)).toBeUndefined()
    expect(choiceShowing([shown('nym', `${SITE}/a`), shown('direct', `${SITE}/b`)], SITE, (origin) => origin === SITE)).toBeUndefined()
  })

  function windowsWith (...tabs: Array<{ id: string, choice?: 'nym' | 'socks5' | 'direct', url?: string, inflight?: string }>): never {
    const records = new Map(tabs.map((tab) => [tab.id, { ...(tab.choice === undefined ? {} : { tunnelChoice: tab.choice }), ...(tab.inflight === undefined ? {} : { inflightUrl: tab.inflight }) }]))
    const live = new Map(tabs.map((tab) => [tab.id, { getURL: () => tab.url ?? '' }]))
    const entry = { window: { isDestroyed: () => false }, tabs: { ids: () => [...records.keys()], record: (id: string) => records.get(id), liveWebContents: (id: string) => live.get(id) } }
    const gone = { window: { isDestroyed: () => true }, tabs: { ids: () => ['x'], record: () => ({ tunnelChoice: 'nym' }), liveWebContents: () => undefined } }
    return { all: () => [entry, gone] } as never
  }

  it('lists only the tabs that carry a choice, with what they show', () => {
    const windows = windowsWith({ id: 'a', choice: 'nym', url: `${SITE}/a` }, { id: 'b', url: 'https://plain.example/' }, { id: 'c', choice: 'direct', url: '', inflight: `${SITE}/c` })
    expect([...tabsWithChoice(windows)]).toEqual([{ choice: 'nym', url: `${SITE}/a`, inflightUrl: undefined }, { choice: 'direct', url: '', inflightUrl: `${SITE}/c` }])
  })

  it('has Orivon ask about a website through the tunnel it was last opened through, until only a page with a way of its own shows it', () => {
    const wayOf = () => 'own' as const
    const plain = windowsWith({ id: 'a', url: `${SITE}/a` })
    expect(tunnelOfAsking(plain, SITE, { showing: undefined, openedThrough: 'nym', wayOf }), 'its direct page still shows after the tunnel\'s tab closed').toBeUndefined()
    expect(tunnelOfAsking(plain, SITE, { showing: 'nym', openedThrough: 'nym', wayOf }), 'the tunnel\'s tab is still there').toBe('nym')
    expect(tunnelOfAsking(plain, 'https://other.example', { showing: undefined, openedThrough: 'nym', wayOf }), 'no page shows it').toBe('nym')
    expect(tunnelOfAsking(plain, SITE, { showing: undefined, openedThrough: 'nym', wayOf: () => 'unknown' }), 'a page whose way cannot be told is no direct one').toBe('nym')
    expect(tunnelOfAsking(windowsWith(), SITE, { showing: undefined, openedThrough: undefined, wayOf })).toBeUndefined()
  })

  it('walks no page for a website no tunnel opened', () => {
    const all = vi.fn(() => [])
    expect(tunnelOfAsking({ all }, SITE, { showing: undefined, openedThrough: undefined, wayOf: () => 'own' })).toBeUndefined()
    expect(all).not.toHaveBeenCalled()
  })

  it('counts the choices, as numbers and nothing else', () => {
    const windows = windowsWith({ id: 'a', choice: 'nym' }, { id: 'b', choice: 'nym' }, { id: 'c', choice: 'socks5' }, { id: 'd' })
    const word = (choice: string): string => choice === 'socks5' ? 'proxy' : choice
    expect(tabChoiceCounts(windows, word)).toEqual({ nym: 2, proxy: 1, direct: 0, installed: 0 })
    expect(tabChoiceCounts({ all: () => [] }, word)).toEqual({ proxy: 0, direct: 0, installed: 0 })
  })
})

describe('the tabs the browser-wide prompt lists', () => {
  interface Fake { id: string, choice?: 'nym' | 'socks5' | 'direct', title?: string, url?: string, sleeping?: { title: string, url: string }, live?: boolean }

  function windowsWith (...windows: ReadonlyArray<readonly Fake[]>): never {
    return {
      all: () => [
        ...windows.map((tabs) => ({
          window: { isDestroyed: () => false },
          tabs: {
            ids: () => tabs.map((tab) => tab.id),
            record: (id: string) => { const tab = tabs.find((one) => one.id === id); return tab === undefined ? undefined : { ...(tab.choice === undefined ? {} : { tunnelChoice: tab.choice }), ...(tab.sleeping === undefined ? {} : { sleeping: tab.sleeping }) } },
            liveWebContents: (id: string) => { const tab = tabs.find((one) => one.id === id); return tab === undefined || tab.live === false ? undefined : { getTitle: () => tab.title ?? '', getURL: () => tab.url ?? '' } }
          }
        })),
        { window: { isDestroyed: () => true }, tabs: { ids: () => ['x'], record: () => ({ tunnelChoice: 'nym' }), liveWebContents: () => undefined } }
      ]
    } as never
  }

  it('is every tab with a choice in every window, by its title, with the choice it keeps', () => {
    const windows = windowsWith(
      [{ id: 'a', choice: 'nym', title: 'News', url: `${SITE}/a` }, { id: 'b', title: 'No choice', url: 'https://plain.example/' }],
      [{ id: 'c', choice: 'direct', title: 'Bank', url: 'https://bank.example/' }]
    )
    expect(browserTunnelTabs(windows)).toEqual([{ title: 'News', choice: 'nym' }, { title: 'Bank', choice: 'direct' }])
  })

  it('names a tab by its address when its page has no title, and by what it kept when it sleeps', () => {
    const windows = windowsWith([
      { id: 'a', choice: 'socks5', title: '   ', url: `${SITE}/a` },
      { id: 'b', choice: 'nym', live: false, sleeping: { title: 'Asleep', url: `${SITE}/b` } },
      { id: 'c', choice: 'nym', live: false, sleeping: { title: '', url: `${SITE}/c` } },
      { id: 'd', choice: 'direct', title: '', url: '' }
    ])
    expect(browserTunnelTabs(windows)).toEqual([
      { title: `${SITE}/a`, choice: 'socks5' },
      { title: 'Asleep', choice: 'nym' },
      { title: `${SITE}/c`, choice: 'nym' },
      { title: '', choice: 'direct' }
    ])
  })

  it('cuts a title a website made very long, and is empty with no tab that has a choice', () => {
    const [long] = browserTunnelTabs(windowsWith([{ id: 'a', choice: 'nym', title: 'x'.repeat(5000), url: '' }]))
    expect(long?.title.length).toBeLessThanOrEqual(300)
    expect(browserTunnelTabs(windowsWith([{ id: 'a', title: 'plain' }]))).toEqual([])
    expect(browserTunnelTabs({ all: () => [] })).toEqual([])
  })
})

describe('createOpenedThrough', () => {
  it('holds the tunnel a website was last opened through, after its tab is gone, until it is opened with none', () => {
    const { opened, tunnelOf } = createOpenedThrough()
    expect(tunnelOf(SITE)).toBeUndefined()
    opened(SITE, 'nym')
    opened('https://other.example', 'own')
    expect(tunnelOf(SITE)).toBe('nym')
    opened(SITE, 'socks5')
    expect(tunnelOf(SITE)).toBe('socks5')
    // A page of the shell, or in a session that says nothing, tells nothing.
    opened(SITE, 'unknown')
    expect(tunnelOf(SITE)).toBe('socks5')
    opened(SITE, 'own')
    expect(tunnelOf(SITE)).toBeUndefined()
  })
})
