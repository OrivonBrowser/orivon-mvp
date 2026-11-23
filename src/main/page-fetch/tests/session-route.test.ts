import { afterEach, describe, expect, it } from 'vitest'
import { ownRouteFor, setOwnRequests } from '../../route/own-requests.js'
import { profilePartition } from '../../route/site-partition.js'
import { sessionRoute } from '../session-route.js'
import type { SessionRoute } from '../session-route.js'

const own = (route: SessionRoute) => () => route
afterEach(() => { setOwnRequests(undefined) })

describe('how the session of an address sends', () => {
  it.each(['nym', 'socks5', 'integration'] as const)('is the tunnel for the profile session of %s, kept or in memory', (profile) => {
    for (const persistable of [true, false]) expect(sessionRoute(profilePartition(profile, persistable), own('ordinary'))).toBe('tunnel')
  })

  it('is direct for the direct profile, whatever the browser-wide setting says', () => {
    expect(sessionRoute(profilePartition('direct', true), own('tunnel'))).toBe('direct')
    expect(sessionRoute(profilePartition('direct', false), own('ordinary'))).toBe('direct')
  })

  it('is what the browser\'s own requests leave by, for the shared session and for any other', () => {
    for (const route of ['ordinary', 'tunnel', 'direct'] as const) {
      expect(sessionRoute(undefined, own(route))).toBe(route)
      expect(sessionRoute('https://app.example', own(route))).toBe(route)
    }
  })

  it('asks about no origin: the session is the browser-wide one, whatever the address read in it is', () => {
    const asked: Array<string | undefined> = []
    sessionRoute(undefined, (...origin: [string?]) => { asked.push(...origin); return 'ordinary' })
    expect(asked).toEqual([])
  })

  it('is the browser-wide route for the shared session although another tab with a tunnel choice shows the address', () => {
    const refusing = async (): Promise<Response> => { throw new Error('no request here') }
    const settings = (everywhere: boolean) => ({ everywhere: () => everywhere, isRouted: () => everywhere, tunnel: refusing, direct: refusing, directSession: () => ({}), siteTunnelled: () => true })
    setOwnRequests(settings(false))
    expect(sessionRoute(undefined, ownRouteFor)).toBe('ordinary')
    setOwnRequests(settings(true))
    expect(sessionRoute(undefined, ownRouteFor)).toBe('tunnel')
  })
})
