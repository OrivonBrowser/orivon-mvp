import { afterEach, describe, expect, it } from 'vitest'
import { hostFrontCredentials } from '../host-front-credentials.js'
import { noteHostRoad } from '../host-road.js'

afterEach(() => { noteHostRoad(false) })

const SHARED = { username: 'shared', password: 'shared-secret' }

function sources (): Parameters<typeof hostFrontCredentials>[0] {
  return {
    nameFront: (info) => info.port === 1001 ? { username: 'name', password: 'name-secret' } : undefined,
    bridge: (info) => info.port === 1002 ? { username: 'bridge', password: 'bridge-secret' } : undefined,
    sharedFront: (port) => port === 2000 ? SHARED : { username: 'wrong-front', password: 'x' }
  }
}

const ask = (port: number, over: { isProxy?: boolean, host?: string } = {}): ReturnType<ReturnType<typeof hostFrontCredentials>> => hostFrontCredentials(sources())({ isProxy: over.isProxy ?? true, host: over.host ?? '127.0.0.1', port })

describe('what the verifier host\'s requests sign in to a front with', () => {
  it('is the name front\'s secret for its own port and the bridge\'s for its own, and no other port is answered by them', () => {
    expect(ask(1001)).toEqual({ username: 'name', password: 'name-secret' })
    expect(ask(1002)).toEqual({ username: 'bridge', password: 'bridge-secret' })
    expect(ask(1003)).toBeUndefined()
  })

  it('is the shared front\'s secret only for the port the requests are pointed at, and nothing once they are not', () => {
    expect(ask(2000)).toBeUndefined()
    noteHostRoad(true, 2000)
    expect(ask(2000)).toEqual(SHARED)
    expect(ask(2001)).toBeUndefined()
    noteHostRoad(false)
    expect(ask(2000)).toBeUndefined()
  })

  it('answers a proxy on this computer\'s loopback and nothing else: not a server\'s challenge, not another host', () => {
    noteHostRoad(true, 2000)
    expect(ask(2000, { isProxy: false })).toBeUndefined()
    expect(ask(2000, { host: '192.0.2.1' })).toBeUndefined()
    expect(ask(1001, { host: 'localhost' })).toBeUndefined()
  })
})
