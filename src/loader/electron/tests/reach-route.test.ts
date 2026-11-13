import { afterEach, describe, expect, it } from 'vitest'
import type { Route } from '../../../broker/route/provider.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { reachHeld, reachIntegrationHost, reachIntegrationOf, reachRouteOf, setReachHold, setReachIntegration, setReachRoute } from '../reach-route.js'

describe('the route of an app\'s third-party reach', () => {
  it('is none until main supplies routes, and then follows them request by request', () => {
    const provider = { connect: async () => { throw new Error('unused') } }
    expect(reachRouteOf('https://one.example')()).toBeUndefined()

    let route: Route | undefined
    setReachRoute((key) => key === 'https://one.example' ? route : undefined)
    const read = reachRouteOf('https://one.example')

    expect(read()).toBeUndefined()
    route = { provider }
    expect(read()).toBe(provider)
    expect(reachRouteOf('https://two.example')()).toBeUndefined()
  })
})

describe('the hosts an app\'s third-party reach never dials', () => {
  it('are none until main supplies them, and then follow the answer request by request', () => {
    expect(reachHeld('x.pending')).toBe(false)
    let pending = true
    setReachHold((host) => pending && host === 'x.pending')
    expect(reachHeld('x.pending')).toBe(true)
    expect(reachHeld('example.com')).toBe(false)
    pending = false
    expect(reachHeld('x.pending')).toBe(false)
  })
})

describe('the way an app\'s third-party reach opens a host on the integration path', () => {
  afterEach(() => { setReachIntegration(undefined); NAME_ROUTER.setGroups([]) })

  it('is none until main supplies it, and then gives the way over the app\'s own route, read request by request', () => {
    const provider = { connect: async () => { throw new Error('unused') } }
    const opening = { connect: async () => { throw new Error('unused') } }
    const routes: Array<Route | undefined> = []
    setReachRoute((key) => key === 'https://one.example' ? { provider } : undefined)
    expect(reachIntegrationOf('https://one.example')()).toBeUndefined()

    const origins: string[] = []
    setReachIntegration({ through: (route, origin) => { origins.push(origin); routes.push(route() === undefined ? undefined : { provider: route() as typeof provider }); return opening } })
    expect(reachIntegrationOf('https://one.example')()).toBe(opening)
    expect(reachIntegrationOf('https://two.example')()).toBe(opening)
    expect(routes.map((route) => route?.provider === provider)).toEqual([true, false])
    expect(origins).toEqual(['https://one.example', 'https://two.example'])

    setReachIntegration(undefined)
    expect(reachIntegrationOf('https://one.example')()).toBeUndefined()
  })

  it('names the hosts the browser\'s table puts on the path, and no others', () => {
    expect(reachIntegrationHost('shop.orv')).toBe(false)
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(reachIntegrationHost('shop.orv')).toBe(true)
    expect(reachIntegrationHost('example.com')).toBe(false)
  })
})
