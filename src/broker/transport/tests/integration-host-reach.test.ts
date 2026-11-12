// A name on the integration path is answered by the name chain and dialled by a front, so an app's `orivon.net` call for one reaches no proxy script of
// the system, no resolver of Chromium's, and no route's far end: an app that is not routed is refused by T20's own question and by the resolver, and a routed app's
// route is never handed the name. The domain here is one whose row was revoked: the launch table maps and claims nothing under it, which is exactly where
// a question decided by that table would let the name through.

import { Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket } from '../../tests/index.test-helpers.js'
import { createBroker } from '../../index.js'
import type { Broker } from '../../broker-contracts.js'
import type { RouteFor, RouteProvider } from '../../route/provider.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { chromiumResolvers } from '../../../main/privacy/chromium-resolver.js'
import { withoutIntegrationNames } from '../../../main/route/integration-names.js'
import { setSystemProxyProbe, systemProxyFor } from '../../../main/route/system-proxy.js'
import { cachingProxyProbe } from '../proxy-probe.js'

const NAME = 'shop.foo'

interface Rig {
  readonly broker: Broker
  /** The URLs put to the session that follows the system's proxy settings, and to the one that holds the copy of them. */
  readonly ordinary: string[]
  readonly copy: string[]
  /** The names Chromium's resolver was asked for. */
  readonly resolved: string[]
  /** What the route was handed: `connect host:port`, `resolve host`. */
  readonly routed: string[]
  /** The addresses dialled directly. */
  readonly dialled: string[]
}

async function rig (options: { routed: boolean }): Promise<Rig> {
  const ordinary: string[] = []
  const copy: string[] = []
  const resolved: string[] = []
  const routed: string[] = []
  const dialled: string[] = []
  setSystemProxyProbe(async (url) => { ordinary.push(url); return 'DIRECT' }, async (url) => { copy.push(url); return 'DIRECT' })
  const resolvers = chromiumResolvers(async (host) => { resolved.push(host); return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] } })
  const provider: RouteProvider = {
    connect: async (host, port) => { routed.push(`connect ${host}:${String(port)}`); return new Socket() },
    resolve: async (host) => { routed.push(`resolve ${host}`); return [{ address: '93.184.216.34', family: 'IPv4' }] },
    udp: async () => ({
      send: async (datagram) => { routed.push(`udp ${datagram.host}`) },
      onDatagram: () => {},
      onClose: () => {},
      close: async () => {}
    })
  }
  const routeFor: RouteFor = withoutIntegrationNames(() => options.routed ? { provider } : undefined)
  const broker = createBroker(baseDeps({
    resolve: resolvers.resolveHost,
    resolveLookup: resolvers.resolveLookup,
    proxyConfigured: cachingProxyProbe(async (url) => await systemProxyFor(url)),
    routeFor,
    dial: async (addresses) => { dialled.push(...addresses); return okSocket() },
    dialSecure: async (target) => { dialled.push(...(target.addresses ?? [])); return okSecureSocket() }
  }))
  broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] }, https: { connect: ['*:*'] } } }))
  await broker.grant(APP, 'tcp.connect', ['*:*'])
  await broker.grant(APP, 'https.connect', ['*:*'])
  return { broker, ordinary, copy, resolved, routed, dialled }
}

beforeEach(() => { NAME_ROUTER.setGroups([{ key: '.foo', rows: [{ kind: 'integration', id: 'resolver', state: 'revoked' }] }]) })

afterEach(() => {
  NAME_ROUTER.setGroups([])
  setSystemProxyProbe(undefined)
})

/** What each call that names `host` ends in: the error code, or `allowed` when the call went through. */
async function askEverything (broker: Broker, host: string): Promise<string[]> {
  const ends = (call: Promise<unknown>): Promise<string> => call.then(() => 'allowed', (error: unknown) => (error as { code: string }).code)
  return [
    await ends(broker.net.connect(APP, { host, port: 443 })),
    await ends(broker.net.connectSecure(APP, { host, port: 443 })),
    await ends(broker.net.lookup(APP, { hostname: host })),
    await ends(broker.net.connect(APP, { host: `${host}.`, port: 443 })),
    await ends(broker.net.connect(APP, { host: host.toUpperCase(), port: 443 }))
  ]
}

describe('an app that is not routed, asking for a name on the integration path outside the launch table', () => {
  it('is the same as any name for another domain: both questions are asked and the call goes through (the control)', async () => {
    const { broker, ordinary, resolved, dialled } = await rig({ routed: false })
    await broker.net.connect(APP, { host: 'shop.bar', port: 443 })
    expect(ordinary).toEqual(['https://shop.bar:443/'])
    expect(resolved).toEqual(['shop.bar'])
    expect(dialled).toEqual(['93.184.216.34'])
  })

  it('is put to neither the system proxy, nor the session that holds its copy, nor Chromium\'s resolver, whichever call names it', async () => {
    const { broker, ordinary, copy, resolved } = await rig({ routed: false })
    await askEverything(broker, NAME)
    expect({ ordinary, copy, resolved }).toEqual({ ordinary: [], copy: [], resolved: [] })
  })

  it('is refused by every call that names it, and never dialled', async () => {
    const { broker, dialled } = await rig({ routed: false })
    expect((await askEverything(broker, NAME)).every((end) => end !== 'allowed')).toBe(true)
    expect(dialled).toEqual([])
  })

  it('is judged a proxied destination by the loader\'s reach path, without the system being asked', async () => {
    const { broker, ordinary, copy } = await rig({ routed: false })
    expect(await broker.app.reachBypassesProxy(APP, NAME, 443)).toBe(true)
    expect({ ordinary, copy }).toEqual({ ordinary: [], copy: [] })
  })
})

describe('a routed app, asking for a name on the integration path', () => {
  it('reaches the route with an ordinary name (the control)', async () => {
    const { broker, routed } = await rig({ routed: true })
    await broker.net.connect(APP, { host: 'shop.bar', port: 443 })
    await broker.net.lookup(APP, { hostname: 'shop.bar' })
    expect(routed).toEqual(['connect shop.bar:443', 'resolve shop.bar'])
  })

  it('hands the route nothing of it, whichever call names it: the route\'s far end would look the name up', async () => {
    const { broker, routed } = await rig({ routed: true })
    const ends = await askEverything(broker, NAME)
    expect(routed).toEqual([])
    expect(ends.every((end) => end !== 'allowed')).toBe(true)
  })

  it('answers with the words of a name that does not resolve, so the call says nothing of which domains are on the path', async () => {
    const { broker } = await rig({ routed: true })
    await expect(broker.net.connect(APP, { host: NAME, port: 443 })).rejects.toMatchObject({ code: 'unreachable', message: `could not resolve ${NAME}` })
    await expect(broker.net.lookup(APP, { hostname: NAME })).rejects.toMatchObject({ code: 'unreachable' })
  })
})
