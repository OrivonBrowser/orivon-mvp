// An app holds a network grant that covers every public name (`*:*`, which an app that speaks to peers declares), and the
// person has installed a name resolver whose namespace the launch did not map (a claimed, pending name: Chromium's resolver
// rules are read once, so the name is any other name to it until the next start). The broker's own questions about a name are
// the system proxy (T20) and Chromium's resolver, both wired here exactly as `ipc-subsystem.ts` wires them. This shows whether
// such a name reaches either one from an app's call, and that it does not.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket } from '../../tests/index.test-helpers.js'
import { createBroker } from '../../index.js'
import type { Broker } from '../../broker-contracts.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { chromiumResolvers } from '../../../main/privacy/chromium-resolver.js'
import { setSystemProxyProbe, systemProxyFor } from '../../../main/route/system-proxy.js'
import { cachingProxyProbe } from '../proxy-probe.js'

const PENDING = 'pendingns'

interface Rig {
  readonly broker: Broker
  /** The URLs put to the session that follows the system's proxy settings, and to the one that holds the copy of them. */
  readonly ordinary: string[]
  readonly copy: string[]
  /** The names Chromium's resolver was asked for. */
  readonly resolved: string[]
  /** The addresses dialled. */
  readonly dialled: string[]
}

async function rig (): Promise<Rig> {
  const ordinary: string[] = []
  const copy: string[] = []
  const resolved: string[] = []
  const dialled: string[] = []
  setSystemProxyProbe(async (url) => { ordinary.push(url); return 'DIRECT' }, async (url) => { copy.push(url); return 'DIRECT' })
  const resolvers = chromiumResolvers(async (host) => { resolved.push(host); return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] } })
  const broker = createBroker(baseDeps({
    resolve: resolvers.resolveHost,
    resolveLookup: resolvers.resolveLookup,
    proxyConfigured: cachingProxyProbe(async (url) => await systemProxyFor(url)),
    dial: async (addresses) => { dialled.push(...addresses); return okSocket() },
    dialSecure: async (target) => { dialled.push(...(target.addresses ?? [])); return okSecureSocket() }
  }))
  broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] }, https: { connect: ['*:*'] } } }))
  await broker.grant(APP, 'tcp.connect', ['*:*'])
  await broker.grant(APP, 'https.connect', ['*:*'])
  return { broker, ordinary, copy, resolved, dialled }
}

beforeEach(() => { BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor([`.${PENDING}`])) })

afterEach(() => {
  BUILTIN_ADDRESSES.claimNamespaces(undefined)
  setSystemProxyProbe(undefined)
})

describe('a name under a namespace that is claimed and not yet mapped, asked for by an app whose grant covers every public name', () => {
  it('is the same as any name before the claim: both questions are asked and the call goes through (the control)', async () => {
    BUILTIN_ADDRESSES.claimNamespaces(undefined)
    const { broker, ordinary, resolved, dialled } = await rig()
    await broker.net.connect(APP, { host: `site.${PENDING}`, port: 443 })
    expect(ordinary).toEqual([`https://site.${PENDING}:443/`])
    expect(resolved).toEqual([`site.${PENDING}`])
    expect(dialled).toEqual(['93.184.216.34'])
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

  it('is denied to every call that names it', async () => {
    const { broker } = await rig()
    expect(await askEverything(broker, `site.${PENDING}`)).toEqual(['denied', 'denied', 'denied', 'denied', 'denied'])
  })

  it('is put to neither the system proxy nor Chromium\'s resolver, so no script of the system and no DNS server hears of it', async () => {
    const { broker, ordinary, copy, resolved } = await rig()
    await askEverything(broker, `site.${PENDING}`)
    expect({ ordinary, copy, resolved }).toEqual({ ordinary: [], copy: [], resolved: [] })
  })

  it('is never dialled', async () => {
    const { broker, dialled } = await rig()
    await askEverything(broker, `site.${PENDING}`)
    expect(dialled).toEqual([])
  })

  it('is judged a proxied destination by the loader\'s reach path, which asks the same question before it dials', async () => {
    const { broker, ordinary, copy } = await rig()
    expect(await broker.app.reachBypassesProxy(APP, `site.${PENDING}`, 443)).toBe(true)
    expect(await broker.app.reachBypassesProxy(APP, 'peer.example', 443)).toBe(false)
    expect(ordinary).toEqual(['https://peer.example:443/'])
    expect(copy).toEqual([])
  })
})
