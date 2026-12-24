// The way of a page is the way of the session it runs in, and of nothing else.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session, WebContents } from 'electron'

const defaultSession = { name: 'default' }
vi.mock('electron', () => ({ session: { defaultSession } }))
const appSessions = new Set<object>()
vi.mock('../../../loader/electron/app-partitions.js', () => ({ isAppSession: (target: object) => appSessions.has(target) }))

const SITE = 'https://site.example'
const { announceWebsiteSession } = await import('../website-sessions.js')
const { markDashboardSession } = await import('../../newtab/dashboard-sessions.js')
const { setTabTunnelSource } = await import('../../route/tab-tunnel.js')
const { noteTunnelledPage, noteWorksFor, tunnelOfContents, wayForWork, wayOfPage, wayOfReadsIn } = await import('../page-way.js')

const sessionOf = (name: string): Session => ({ name }) as unknown as Session
const pageIn = (running: object, destroyed = false, id = 1): WebContents => ({ id, session: running, isDestroyed: () => destroyed }) as unknown as WebContents

const nym = sessionOf('nym profile')
const proxy = sessionOf('proxy profile')
const direct = sessionOf('direct profile')
const temporary = sessionOf('one tab opened through a tunnel')
announceWebsiteSession(nym, 'nym', 'persist:tunnel-profile')
announceWebsiteSession(proxy, 'socks5', 'proxy-profile-memory')
announceWebsiteSession(direct, undefined, 'persist:direct-profile')
announceWebsiteSession(temporary, 'nym')
beforeEach(() => { appSessions.clear(); setTabTunnelSource(undefined) })

describe('wayOfPage', () => {
  it('is the tunnel of the profile the page runs in, and the origin\'s own in every other session of an origin', () => {
    const app = sessionOf('an app\'s partition')
    appSessions.add(app)
    expect([nym, proxy, direct, defaultSession, app].map((running) => wayOfPage(pageIn(running), SITE))).toEqual(['nym', 'socks5', 'own', 'own', 'own'])
    expect(wayOfPage(pageIn(sessionOf('a local file\'s')), 'file:///home/me/page.html')).toBe('own')
  })

  it('cannot be told for a page that is gone, or in a session no page of an origin runs in', () => {
    expect(wayOfPage(pageIn(nym, true), SITE)).toBe('unknown')
    expect(wayOfPage(pageIn(temporary), SITE)).toBe('unknown')
    expect(wayOfPage(pageIn(sessionOf('another')), SITE)).toBe('unknown')
  })

  it('is the way of the page it works for, for a process with a session of its own', () => {
    const host = pageIn(sessionOf('a child host\'s'))
    noteWorksFor(host, 'nym')
    expect(wayOfPage(host, SITE)).toBe('nym')
  })
})

describe('the way of an integration\'s dashboard, which runs as its site in a sealed session', () => {
  const sealed = sessionOf('a dashboard\'s')
  markDashboardSession(sealed, SITE)
  /** The tabs that hold a dashboard, by its web contents, each with its choice. */
  const tabs = (choices: Record<number, string | undefined>): void => {
    setTabTunnelSource({ choiceOfContents: (id) => choices[id], choiceOfPage: (id) => choices[id], isInTab: (id) => id in choices, kindShowing: () => undefined, choiceShowing: () => undefined } as Parameters<typeof setTabTunnelSource>[0])
  }

  it('is its tab\'s tunnel, else the site\'s own, and cannot be told once it is in no tab', () => {
    tabs({ 1: undefined, 2: 'socks5', 3: 'direct' })
    expect([1, 2, 3, 4].map((id) => wayOfPage(pageIn(sealed, false, id), SITE))).toEqual(['own', 'socks5', 'own', 'unknown'])
    expect(wayOfPage(pageIn(sealed), 'https://other.example'), 'it is no page of another site').toBe('unknown')
  })

  it('is what works for it takes too, by the site\'s own tunnel when it has one', () => {
    tabs({ 1: undefined, 2: 'socks5' })
    const hub = (profile?: string): Parameters<typeof wayForWork>[0] => ({ senderAttributed: () => true, routes: { hub: { isApp: () => false, profileFor: () => profile as never } } })
    expect(wayForWork(hub(), pageIn(sealed, false, 1), SITE)).toBe('own')
    expect(wayForWork(hub(), pageIn(sealed, false, 2), SITE)).toBe('socks5')
    expect(wayForWork(hub('nym'), pageIn(sealed, false, 1), SITE)).toBe('nym')
  })
})

describe('wayOfReadsIn', () => {
  it('is the page\'s tunnel, else its tab\'s, else its website\'s own; nothing is said for an app, a page of the browser\'s own or no page, and one that is gone cannot be told', () => {
    setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: (id) => id === 41 ? 'nym' : id === 42 ? 'socks5' : undefined, isInTab: () => true, kindShowing: () => undefined, choiceShowing: () => undefined })
    const app = sessionOf('an app\'s partition')
    appSessions.add(app)
    expect([pageIn(nym, false, 41), pageIn(defaultSession, false, 42), pageIn(defaultSession, false, 43), pageIn(app, false, 44), pageIn(sessionOf('settings'), false, 45), undefined, pageIn(nym, true, 41)].map(wayOfReadsIn))
      .toEqual(['nym', 'socks5', 'own', undefined, undefined, undefined, 'unknown'])
  })
})

describe('tunnelOfContents', () => {
  it('is the tunnel a page ran in, still told once it is gone, and none for a page in no profile', () => {
    noteTunnelledPage({ id: 1, session: nym })
    noteTunnelledPage({ id: 2, session: direct })
    noteTunnelledPage({ id: 3, session: temporary })
    expect([1, 2, 3, 4].map(tunnelOfContents)).toEqual(['nym', undefined, undefined, undefined])
  })

  it('is the tunnel of the page a process works for', () => {
    noteWorksFor(Object.assign(pageIn(sessionOf('a child host\'s')), { id: 5 }), 'socks5')
    noteWorksFor(Object.assign(pageIn(sessionOf('another child host\'s')), { id: 6 }), 'own')
    expect([5, 6].map(tunnelOfContents)).toEqual(['socks5', undefined])
  })
})

describe('wayForWork', () => {
  const context = (over: { profile?: string, isApp?: boolean, answered?: boolean } = {}): Parameters<typeof wayForWork>[0] => ({
    senderAttributed: () => over.answered !== false,
    routes: { hub: { isApp: () => over.isApp === true, profileFor: () => over.profile as never } }
  })

  it('is the page\'s own', () => {
    expect(wayForWork(context(), pageIn(nym), SITE)).toBe('nym')
    expect(wayForWork(context({ profile: 'direct' }), pageIn(direct), SITE)).toBe('own')
    expect(wayForWork(context({ isApp: true }), pageIn(defaultSession), SITE)).toBe('own')
  })

  it('starts nothing for a page that is answered no call as its origin', () => {
    expect(wayForWork(context({ answered: false }), pageIn(nym), SITE)).toBe('unknown')
  })

  it('starts nothing for a page that is still outside the profile its website has a tunnel in now', () => {
    expect(wayForWork(context({ profile: 'socks5' }), pageIn(defaultSession), SITE)).toBe('unknown')
    expect(wayForWork(context({ profile: 'socks5' }), pageIn(nym), SITE)).toBe('nym')
  })
})
