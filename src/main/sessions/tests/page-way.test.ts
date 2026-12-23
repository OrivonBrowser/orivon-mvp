// The way of a page is the way of the session it runs in, and of nothing else.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session, WebContents } from 'electron'

const defaultSession = { name: 'default' }
vi.mock('electron', () => ({ session: { defaultSession } }))
const appSessions = new Set<object>()
vi.mock('../../../loader/electron/app-partitions.js', () => ({ isAppSession: (target: object) => appSessions.has(target) }))

const SITE = 'https://site.example'
const { announceWebsiteSession } = await import('../website-sessions.js')
const { noteTunnelledPage, noteWorksFor, tunnelOfContents, wayForWork, wayOfPage } = await import('../page-way.js')

const sessionOf = (name: string): Session => ({ name }) as unknown as Session
const pageIn = (running: object, destroyed = false): WebContents => ({ session: running, isDestroyed: () => destroyed }) as unknown as WebContents

const nym = sessionOf('nym profile')
const proxy = sessionOf('proxy profile')
const direct = sessionOf('direct profile')
const temporary = sessionOf('one tab opened through a tunnel')
announceWebsiteSession(nym, 'nym', 'persist:tunnel-profile')
announceWebsiteSession(proxy, 'socks5', 'proxy-profile-memory')
announceWebsiteSession(direct, undefined, 'persist:direct-profile')
announceWebsiteSession(temporary, 'nym')
beforeEach(() => { appSessions.clear() })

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
