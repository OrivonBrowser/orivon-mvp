// A namespace the browser routes besides `.eth` and the address suffix is a routed suffix like them: the ones the launch maps
// from the installed name resolvers, and a namespace a resolver claims in the run (held until the next start). The root-dot
// spelling of a name under it (`name.live.`, `name.live..`) is a host of its own to a resolver rule and a proxy's bypass rule,
// so each list that names the routed suffixes must be made from the table and not from a copy of it, and each check that
// refuses a name must read the table as it is. These tests map one namespace the way a launch does, claim another, and ask
// every place that decides: the resolver rules, every bypass list, the guard, the front, the fence of the verifier host's fetches.

import { request as httpRequest } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { KNOWN_NAMESPACES } from '../../../protocols/known-namespaces.js'
import { checkUrl } from '../../../protocols/verifier-host/url-fence.js'
import { isInternetHost, namesThisComputer } from '../../../protocols/verifier-host/light-client/server-address.js'
import { setLaunchRules } from '../../verifier/launch-rules.js'
import { createRouteController } from '../route-controller.js'
import type { RouteProxyConfig, RouteSession } from '../route-controller.js'
import { createRouteHub } from '../route-hub.js'
import { RouteStore } from '../route-store.js'
import { startRouteFront } from '../front.js'
import type { RouteFront } from '../front.js'
import { mirroredConfig } from '../proxy-mirror/mirrored-config.js'
import { heldHost, pendingNamespaceOfHost } from '../pending-namespace-guard.js'
import { namesVerifierHost, rootDotBypassRules, routedBypassRules, verifierNameFilter } from '../verifier-name-guard.js'

const PORT = 41_234
/** The namespace a build was asked to map at launch, as an installed resolver's is; and the one the release always maps. */
const LIVE = 'fixturens'
const KNOWN = KNOWN_NAMESPACES[0]?.slice(1) ?? ''
/** A namespace a resolver claims in the run and the launch did not map. */
const PENDING = 'pendingns'
const ROUTED = ['eth', KNOWN, LIVE, 'orivon']
const SPELLINGS = ['.', '..', '...']
const FENCE = { scheme: 'https', ports: ['443'] } as const

/** Chromium's `MatchPattern` over a host, which the resolver rules and its bypass rules use. */
const matches = (host: string, pattern: string): boolean => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`).test(host)
const patternOf = (clause: string): string => clause.split(' ')[1] ?? ''

let rules: string[] = []
const fronts: RouteFront[] = []

beforeAll(() => {
  const switches = new Map<string, string>()
  const app = { getPath: () => mkdtempSync(join(tmpdir(), 'orivon-live-root-dot-')), commandLine: { getSwitchValue: () => '', appendSwitch: (name: string, value?: string) => { switches.set(name, value ?? '') } } }
  setLaunchRules(app as unknown as Parameters<typeof setLaunchRules>[0], { addresses: BUILTIN_ADDRESSES, port: () => PORT, testNamespaces: () => [`.${LIVE}`], env: {} })
  rules = (switches.get('host-resolver-rules') ?? '').split(',')
  BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor([`.${PENDING}`]))
})

afterAll(async () => {
  for (const front of fronts) await front.close()
})

describe('the namespace the launch mapped', () => {
  it('is routed, so the lists below are made for it', () => {
    expect(BUILTIN_ADDRESSES.routedSuffixes()).toEqual(ROUTED)
    expect(BUILTIN_ADDRESSES.routesToVerifier(`name.${LIVE}`)).toBe(true)
  })

  it('has its root-dot spellings refused by the resolver rules, and its dotless names served', () => {
    for (const suffix of ROUTED) {
      expect(rules, suffix).toContain(`MAP *.${suffix}. ~NOTFOUND`)
      expect(rules, suffix).toContain(`MAP *.${suffix}..* ~NOTFOUND`)
      const served = patternOf(rules.find((clause) => clause.startsWith(`MAP *.${suffix} `)) ?? '')
      const refusedOne = patternOf(`MAP *.${suffix}. ~NOTFOUND`)
      const refusedMore = patternOf(`MAP *.${suffix}..* ~NOTFOUND`)
      expect(matches(`name.${suffix}`, served), `${suffix} served`).toBe(true)
      expect(matches(`name.${suffix}.`, refusedOne), `${suffix} one dot`).toBe(true)
      for (const host of [`name.${suffix}..`, `name.${suffix}...`, `name.${suffix}..x`, `a.b.${suffix}..`]) expect(matches(host, refusedMore), host).toBe(true)
      for (const host of [`name.${suffix}`, `name.${suffix}.example.com`]) expect(matches(host, refusedOne) || matches(host, refusedMore), host).toBe(false)
    }
  })

  it('has its root-dot spelling in every list a front or a system proxy is bypassed for', () => {
    expect(rootDotBypassRules()).toEqual(ROUTED.map((suffix) => `*.${suffix}.`))
    expect(routedBypassRules()).toEqual(ROUTED.flatMap((suffix) => [`*.${suffix}`, `*.${suffix}.`]))
    const mirrored = mirroredConfig({ kind: 'manual', proxyRules: 'http=proxy.test:3128', exceptions: ['localhost'] })?.proxyBypassRules?.split(';') ?? []
    for (const suffix of ROUTED) expect(mirrored, `copied system proxy, ${suffix}`).toEqual(expect.arrayContaining([`*.${suffix}`, `*.${suffix}.`]))
  })

  it('has it in the exceptions of every session the controller points at a front, and of the requests made with no session', async () => {
    const APP = 'https://one.example'
    const SITE = 'https://news.example'
    const store = new RouteStore(null)
    let everywhere = false
    const hub = createRouteHub({ store, targetOf: () => ({ host: '127.0.0.1', port: 9050 }), defaultKind: () => 'socks5', everywhere: () => everywhere, isApp: (origin) => origin === APP, providerFor: () => ({ connect: async () => { throw new Error('unused') } }) })
    const configs: RouteProxyConfig[] = []
    const controller = createRouteController({
      hub,
      broker: () => ({ dropOrigin: async () => {} }),
      sessionFor: () => session(),
      embedPartition: (origin) => `embed:${origin}`,
      allContents: () => [],
      onContentsCreated: () => {},
      onLogin: () => {},
      sharedBypass: () => routedBypassRules().join(';'),
      rootDotBypass: () => rootDotBypassRules().join(';'),
      setAppProxy: async (config) => { configs.push(config) }
    })
    /** A session that keeps the bypass list it was last pointed with. */
    const session = (): RouteSession & { last: () => string[] } => {
      const given: string[] = []
      return { setProxy: async (config) => { given.push(config.proxyBypassRules ?? '') }, closeAllConnections: async () => {}, last: () => (given.at(-1) ?? '').split(';') }
    }
    const rootDot = ROUTED.map((suffix) => `*.${suffix}.`)
    try {
      store.setEntry(APP, 'socks5')
      store.setEntry(SITE, 'socks5')
      const app = session()
      await controller.prepare(APP, app)
      const temporary = session()
      await controller.prepareTemporary(temporary, { port: 41_001, username: 'orivon', secret: 'temporary-secret' }, 'socks5')
      const site = session()
      await controller.prepareSite(SITE, site, routedBypassRules().join(';'))
      const previous = everywhere
      everywhere = true
      hub.everywhereChanged(previous)
      await controller.settled()
      expect(app.last(), 'an app\'s session').toEqual(expect.arrayContaining(rootDot))
      expect(temporary.last(), 'a temporary tab\'s session').toEqual(expect.arrayContaining(rootDot))
      expect(site.last(), 'a website\'s own session').toEqual(expect.arrayContaining([...rootDot, ...ROUTED.map((suffix) => `*.${suffix}`)]))
      expect((configs.at(-1)?.proxyBypassRules ?? '').split(';'), 'the requests made with no session').toEqual(expect.arrayContaining(rootDot))
    } finally {
      await hub.dispose()
    }
  })

  it('is named by the guard, in every spelling, for the requests a proxy would carry', () => {
    expect(verifierNameFilter().urls).toEqual(['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'])
    for (const suffix of ROUTED) {
      for (const scheme of ['https', 'http', 'wss', 'ws']) {
        for (const dots of ['', ...SPELLINGS, '..x', '..x.']) expect(namesVerifierHost(`${scheme}://name.${suffix}${dots}/`), `${scheme} ${suffix}${dots}`).toBe(true)
      }
    }
    expect(namesVerifierHost(`https://name.${LIVE}.example.com./`)).toBe(false)
  })

  it('is refused by the front, whatever the number of dots, before the route is asked', async () => {
    const asked: string[] = []
    const front = await startRouteFront({ provider: () => ({ connect: async (host) => { asked.push(host); throw new Error('unused') } }), secret: 'live-namespace-secret' })
    fronts.push(front)
    const authorisation = `Basic ${Buffer.from(`${front.username}:${front.secret}`).toString('base64')}`
    const status = async (host: string): Promise<number> => await new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port: front.port, method: 'GET', path: `http://${host}/`, headers: { host, 'proxy-authorization': authorisation } }, (res) => { res.resume(); resolve(res.statusCode ?? 0) })
      req.on('error', reject)
      req.end()
    })
    for (const suffix of ROUTED) for (const dots of ['', ...SPELLINGS, '..x', '..x.']) expect(await status(`name.${suffix}${dots}`), `${suffix}${dots}`).toBe(403)
    expect(await status(`a..${LIVE}`)).toBe(403)
    expect(asked).toEqual([])
  })

  it('is fenced from the verifier host\'s fetches and kept out of the servers the person may type', async () => {
    for (const suffix of ROUTED) {
      for (const dots of ['', ...SPELLINGS, '....', '..x', '..x.']) {
        const asked: string[] = []
        const check = await checkUrl(`https://name.${suffix}${dots}/x`, { resolveHost: async (name) => { asked.push(name); return ['93.184.216.34'] } }, FENCE)
        expect(check, `${suffix}${dots}`).toMatchObject({ ok: false })
        expect(asked, `${suffix}${dots}`).toEqual([])
        expect(namesThisComputer(`name.${suffix}${dots}`), `${suffix}${dots}`).toBe(true)
      }
    }
    expect(isInternetHost(`name.${LIVE}.`)).toBe(false)
  })
})

describe('a namespace a resolver claims in the run and the launch did not map', () => {
  it('is held in every spelling: no tunnel carries it, no fetch is made for it and the guard cancels it', async () => {
    expect(BUILTIN_ADDRESSES.routesToVerifier(`name.${PENDING}`)).toBe(false)
    for (const dots of ['', '.', '..', '...', '....', '..x', '..x.']) {
      const host = `name.${PENDING}${dots}`
      expect(pendingNamespaceOfHost(host, BUILTIN_ADDRESSES), host).toBe(`.${PENDING}`)
      expect(heldHost(host, BUILTIN_ADDRESSES), host).toBe(true)
      expect(namesThisComputer(host), host).toBe(true)
      const asked: string[] = []
      expect(await checkUrl(`https://${host}/x`, { resolveHost: async (name) => { asked.push(name); return ['93.184.216.34'] } }, FENCE), host).toMatchObject({ ok: false })
      expect(asked, host).toEqual([])
    }
    expect(heldHost(`a..${PENDING}`, BUILTIN_ADDRESSES)).toBe(true)
  })

  it('is on no list of the routed ones: Chromium was not told to send it to the verifier', () => {
    expect(rules.join(',')).not.toContain(PENDING)
    expect(routedBypassRules().join(';')).not.toContain(PENDING)
    expect(namesVerifierHost(`https://name.${PENDING}./`)).toBe(false)
  })
})
