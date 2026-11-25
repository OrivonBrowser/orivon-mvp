import { afterEach, describe, expect, it } from 'vitest'
import { ownRouteFor, setOwnRequests } from '../../route/own-requests.js'
import { profilePartition } from '../../route/site-partition.js'
import { sessionRoute } from '../session-route.js'
import type { SessionRoute } from '../session-route.js'

const own = (route: SessionRoute) => () => route
const never = (): boolean => false
const APP_PARTITION = 'orivon-app-partition'
afterEach(() => { setOwnRequests(undefined) })

describe('how the session of an address sends', () => {
  it.each(['nym', 'socks5', 'integration'] as const)('is the tunnel for the profile session of %s, kept or in memory', (profile) => {
    for (const persistable of [true, false]) expect(sessionRoute(profilePartition(profile, persistable), own('ordinary'), never)).toBe('tunnel')
  })

  it('is direct for the direct profile, whatever the browser-wide setting says', () => {
    expect(sessionRoute(profilePartition('direct', true), own('tunnel'), () => true)).toBe('direct')
    expect(sessionRoute(profilePartition('direct', false), own('ordinary'), () => true)).toBe('direct')
  })

  it('is what the browser\'s own requests leave by, for the shared session', () => {
    for (const route of ['ordinary', 'tunnel', 'direct'] as const) expect(sessionRoute(undefined, own(route), never)).toBe(route)
  })

  it('is the tunnel for a session of an app\'s own that leaves by a tunnel, whatever the browser-wide setting says: never ordinary, so never judged by a lookup here or pinned', () => {
    for (const route of ['ordinary', 'tunnel', 'direct'] as const) expect(sessionRoute(APP_PARTITION, own(route), () => true), route).toBe('tunnel')
  })

  it('is not the browser-wide tunnel for a session of an app\'s own that does not leave by one, as an app set to go direct while the whole browser is on a tunnel', () => {
    for (const route of ['ordinary', 'tunnel', 'direct'] as const) expect(sessionRoute(APP_PARTITION, own(route), never), route).toBe('ordinary')
  })

  it('does not ask whether the shared session or a profile session is on a tunnel: the browser-wide route and the profile say', () => {
    const asked: string[] = []
    const ask = (): boolean => { asked.push('asked'); return true }
    expect(sessionRoute(undefined, own('ordinary'), ask)).toBe('ordinary')
    expect(sessionRoute(profilePartition('direct', true), own('tunnel'), ask)).toBe('direct')
    expect(sessionRoute(profilePartition('nym', true), own('ordinary'), ask)).toBe('tunnel')
    expect(asked).toEqual([])
  })

  it('asks about no origin: the session is the browser-wide one, whatever the address read in it is', () => {
    const asked: Array<string | undefined> = []
    sessionRoute(undefined, (...origin: [string?]) => { asked.push(...origin); return 'ordinary' }, never)
    expect(asked).toEqual([])
  })

  it('is the browser-wide route for the shared session although another tab with a tunnel choice shows the address', () => {
    const refusing = async (): Promise<Response> => { throw new Error('no request here') }
    const settings = (everywhere: boolean) => ({ everywhere: () => everywhere, isRouted: () => everywhere, tunnel: refusing, direct: refusing, directSession: () => ({}), siteTunnelled: () => true })
    setOwnRequests(settings(false))
    expect(sessionRoute(undefined, ownRouteFor, never)).toBe('ordinary')
    setOwnRequests(settings(true))
    expect(sessionRoute(undefined, ownRouteFor, never)).toBe('tunnel')
  })
})
