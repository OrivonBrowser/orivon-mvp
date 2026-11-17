import { afterEach, describe, expect, it } from 'vitest'
import type { Route } from '../../../broker/route/provider.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { reachFoundNameOf, reachIntegrationHost, reachIntegrationOf, reachRouteOf, setReachFoundNames, setReachIntegration, setReachRoute } from '../reach-route.js'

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

describe('the names an app\'s third-party reach never looks up', () => {
  afterEach(() => { setReachFoundNames(undefined) })

  it('are none until main supplies the judgement, and then follow it request by request, asked for the app that makes the request', () => {
    expect(reachFoundNameOf('https://one.example')('shop.tunnelled')).toBe(false)

    const asked: string[] = []
    let refusing = true
    setReachFoundNames({ refuses: (origin, host) => { asked.push(`${origin} ${host}`); return refusing && origin === 'https://one.example' } })
    const refused = reachFoundNameOf('https://one.example')
    expect(refused('shop.tunnelled')).toBe(true)
    expect(reachFoundNameOf('https://two.example')('shop.tunnelled')).toBe(false)
    refusing = false
    expect(refused('shop.tunnelled')).toBe(false)
    expect(asked).toEqual(['https://one.example shop.tunnelled', 'https://two.example shop.tunnelled', 'https://one.example shop.tunnelled'])

    setReachFoundNames(undefined)
    refusing = true
    expect(refused('shop.tunnelled')).toBe(false)
  })
})
