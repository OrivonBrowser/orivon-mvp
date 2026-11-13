// An app holds a network grant that covers every public name (`*:*`, which an app that speaks to peers declares), and the
// person has installed a name resolver whose namespace the launch did not map (a claimed, pending name: Chromium's resolver
// rules are read once, so the name is any other name to it until the next start). The broker's own questions about a name are
// the system proxy (T20) and Chromium's resolver, both wired here exactly as `ipc-subsystem.ts` wires them. This shows what such
// a name does from an app's call: it reaches neither one, and it ends in the very words a name that does not exist ends in, so
// the app cannot tell which namespaces the person has installed and not yet mapped.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket } from '../../tests/index.test-helpers.js'
import { createBroker } from '../../index.js'
import type { Broker } from '../../broker-contracts.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { chromiumResolvers } from '../../../main/privacy/chromium-resolver.js'
import { setSystemProxyProbe, systemProxyForApp } from '../../../main/route/system-proxy.js'
import { cachingProxyProbe } from '../proxy-probe.js'

const PENDING = 'pendingns'
/** A name under no namespace anyone claims, which Chromium cannot resolve. */
const GONE = 'gone.example'
const NOT_RESOLVED = 'net::ERR_NAME_NOT_RESOLVED'
const PROXIED = 'PROXY corp.example:3128'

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

/** `system` is what the session that follows the system's proxy settings answers for any URL. */
async function rig (system = 'DIRECT'): Promise<Rig> {
  const ordinary: string[] = []
  const copy: string[] = []
  const resolved: string[] = []
  const dialled: string[] = []
  setSystemProxyProbe(async (url) => { ordinary.push(url); return system }, async (url) => { copy.push(url); return system })
  const resolvers = chromiumResolvers(async (host) => {
    resolved.push(host)
    if (host.toLowerCase().endsWith(GONE)) throw new Error(NOT_RESOLVED)
    return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }
  })
  const broker = createBroker(baseDeps({
    resolve: resolvers.resolveHost,
    resolveLookup: resolvers.resolveLookup,
    proxyConfigured: cachingProxyProbe(async (url) => await systemProxyForApp(url)),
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

/** The name in an error's words, whichever way the call spelled it: the broker hands the resolver the name in its canonical form. */
const NAME_IN_WORDS = /\bsite\.[a-z.]+/gi

/** What a call ends in: `allowed`, or the error's code, words (with the name left out) and platform code. */
async function endOf (call: Promise<unknown>): Promise<string> {
  try {
    await call
    return 'allowed'
  } catch (error) {
    const { code, message, platformCode } = error as { code: string, message: string, platformCode?: string }
    return `${code} | ${message.replace(NAME_IN_WORDS, '<name>')} | ${platformCode ?? 'no platform code'}`
  }
}

/** What every call that names `host` ends in, the name in four spellings. */
async function askEverything (broker: Broker, host: string): Promise<string[]> {
  const dotted = `${host}.`
  const shouted = host.toUpperCase()
  return [
    await endOf(broker.net.connect(APP, { host, port: 443 })),
    await endOf(broker.net.connectSecure(APP, { host, port: 443 })),
    await endOf(broker.net.lookup(APP, { hostname: host })),
    await endOf(broker.net.connect(APP, { host: dotted, port: 443 })),
    await endOf(broker.net.connect(APP, { host: shouted, port: 443 }))
  ]
}

describe('a name under a namespace that is claimed and not yet mapped, asked for by an app whose grant covers every public name', () => {
  it('is the same as any name before the claim: both questions are asked and the call goes through (the control)', async () => {
    BUILTIN_ADDRESSES.claimNamespaces(undefined)
    const { broker, ordinary, resolved, dialled } = await rig()
    await broker.net.connect(APP, { host: `site.${PENDING}`, port: 443 })
    expect(ordinary).toEqual([`https://site.${PENDING}:443/`])
    expect(resolved).toEqual([`site.${PENDING}`])
    expect(dialled).toEqual(['93.184.216.34'])
  })

  it('ends as a name that does not exist ends, in every call and every spelling: unreachable, with the words and the platform code Chromium gives', async () => {
    const { broker } = await rig()
    const pending = await askEverything(broker, `site.${PENDING}`)
    const gone = await askEverything(broker, `site.${GONE}`)
    expect(gone).toEqual(Array(5).fill(`unreachable | could not resolve <name> | ${NOT_RESOLVED}`))
    expect(pending).toEqual(gone)
  })

  it('ends as a name that does not exist ends while a system proxy applies, too: denied, since no call goes around a proxy', async () => {
    const { broker } = await rig(PROXIED)
    const pending = await askEverything(broker, `site.${PENDING}`)
    const gone = await askEverything(broker, `site.${GONE}`)
    expect(gone.map((end) => end.split(' | ')[0])).toEqual(Array(5).fill('denied'))
    expect(pending).toEqual(gone)
  })

  it('is put to neither the system proxy nor Chromium\'s resolver, so no script of the system and no DNS server hears of it', async () => {
    const { broker, ordinary, copy, resolved } = await rig()
    await askEverything(broker, `site.${PENDING}`)
    expect(ordinary.filter((url) => url.toLowerCase().includes(PENDING))).toEqual([])
    expect({ copy, resolved }).toEqual({ copy: [], resolved: [] })
  })

  it('is never dialled', async () => {
    const { broker, dialled } = await rig()
    await askEverything(broker, `site.${PENDING}`)
    expect(dialled).toEqual([])
  })

  it('is judged by the loader\'s reach path as a name that does not exist is, which asks the same question before it dials', async () => {
    for (const system of ['DIRECT', PROXIED]) {
      const { broker, ordinary, copy } = await rig(system)
      const pending = await broker.app.reachBypassesProxy(APP, `site.${PENDING}`, 443)
      const gone = await broker.app.reachBypassesProxy(APP, `site.${GONE}`, 443)
      expect(pending, system).toBe(gone)
      expect(pending, system).toBe(system !== 'DIRECT')
      expect(ordinary.filter((url) => url.includes(PENDING)), system).toEqual([])
      expect(copy, system).toEqual([])
    }
  })
})
