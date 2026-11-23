import { describe, expect, it } from 'vitest'
import { profilePartition } from '../../route/site-partition.js'
import { sessionRoute } from '../session-route.js'
import type { SessionRoute } from '../session-route.js'

const own = (route: SessionRoute) => () => route

describe('how the session of an address sends', () => {
  it.each(['nym', 'socks5', 'integration'] as const)('is the tunnel for the profile session of %s, kept or in memory', (profile) => {
    for (const persistable of [true, false]) expect(sessionRoute(profilePartition(profile, persistable), 'https://example.com', own('ordinary'))).toBe('tunnel')
  })

  it('is direct for the direct profile, whatever the browser-wide setting says', () => {
    expect(sessionRoute(profilePartition('direct', true), 'https://example.com', own('tunnel'))).toBe('direct')
    expect(sessionRoute(profilePartition('direct', false), 'https://example.com', own('ordinary'))).toBe('direct')
  })

  it('is what the browser\'s own requests about the origin do, for the shared session and for any other', () => {
    for (const route of ['ordinary', 'tunnel', 'direct'] as const) {
      expect(sessionRoute(undefined, 'https://example.com', own(route))).toBe(route)
      expect(sessionRoute('https://app.example', 'https://app.example', own(route))).toBe(route)
    }
  })

  it('asks about the origin it was given', () => {
    const asked: string[] = []
    sessionRoute(undefined, 'https://asked.example', (origin) => { asked.push(origin); return 'ordinary' })
    expect(asked).toEqual(['https://asked.example'])
  })
})
