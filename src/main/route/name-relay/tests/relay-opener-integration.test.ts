// The relay's opener for a host on the integration path: it hands the host to the integration opener with the relay's own road (the
// proxy the system names, an address given to it, a name handed over as a name), and the name never reaches a lookup that was not
// made for it.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { routeDomains, routeNothing } from '../../../../protocols/tests/name-router.test-helpers.js'
import type { NameOutcome } from '../../../../protocols/name-outcome.js'
import { NameRouter } from '../../../../protocols/name-router.js'
import { DIRECT_ROUTE } from '../../../../protocols/route-pace.js'
import type { FrontTarget } from '../../front.js'
import { FrontRefusal } from '../../front.js'
import { createFrontCounts } from '../../integration-counts.js'
import { createAskLimit } from '../../ask-limit.js'
import { createIntegrationOpener, NAME_NO_PUBLIC_ADDRESS } from '../../integration-opener.js'
import type { TunnelKind } from '../../route-state.js'
import { createRelayFailures, RelayRefusal } from '../relay-failures.js'
import { createRelayCarrier, createRelayOpener } from '../relay-opener.js'
import type { RelayOpenerDeps } from '../relay-opener.js'
import type { ProxyEntry } from '../../../../broker/route/proxy-upstream.js'
import type { LookupAbout } from '../proxied-lookup.js'
import { closeAll, keep, readBytes, startConnectProxy, startEcho } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(async () => {
  routeNothing()
  await closeAll()
})

const PUBLIC = '93.184.216.34'
const NAME = 'shop.orv'

function targetOf (host = NAME, port = 443, signal: AbortSignal = new AbortController().signal): FrontTarget {
  return { host, port, url: `${port === 80 ? 'http' : 'https'}://${host}${port === 80 || port === 443 ? '' : `:${String(port)}`}/`, signal }
}

async function rig (options: { outcome: NameOutcome, answer: string, direct?: readonly string[], directFails?: Error, verifier?: number }) {
  const router = new NameRouter()
  router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
  const lookups: Array<{ host: string, about: LookupAbout | undefined }> = []
  const directLookups: string[] = []
  const counts = createFrontCounts('relay')
  const askedOn: Array<TunnelKind | undefined> = []
  const integration = createIntegrationOpener({ router, askOutcome: async (_host, route) => { askedOn.push(route); return options.outcome }, verifierPort: (port) => port === 443 ? options.verifier : undefined })
  const deps: RelayOpenerDeps = {
    systemAnswer: async () => options.answer,
    lookup: async (host: string, _via: ProxyEntry, about?: LookupAbout) => { lookups.push({ host, about }); return { addresses: [PUBLIC] } },
    drop: () => {},
    lookupDirect: async (host) => {
      directLookups.push(host)
      if (options.directFails !== undefined) throw options.directFails
      return options.direct ?? []
    },
    failures: createRelayFailures(),
    integration: { open: integration, counts, pace: DIRECT_ROUTE, asks: createAskLimit(), router }
  }
  return { open: createRelayOpener(deps), deps, lookups, directLookups, counts, router, askedOn }
}

describe('a host on the integration path', () => {
  it('asks the chain on the host\'s own road, since the relay is on no tunnel profile, and records its decision there', async () => {
    const verifier = await startEcho('verifier')
    const { open, askedOn, router } = await rig({ outcome: { kind: 'content' }, answer: 'DIRECT', verifier: verifier.port })
    keep(await open(targetOf()))
    expect(askedOn).toEqual([undefined])
    expect(router.decisionOf(NAME, undefined)).toBe('content')
    expect(router.decisionOf(NAME, 'nym')).toBeUndefined()
  })

  it('is spliced to the verifier\'s listener for content, with no lookup and no question to the system', async () => {
    const verifier = await startEcho('verifier')
    const asked: string[] = []
    const { open, lookups, directLookups, counts, deps } = await rig({ outcome: { kind: 'content' }, answer: 'DIRECT', verifier: verifier.port })
    const socket = keep(await createRelayOpener({ ...deps, systemAnswer: async (url) => { asked.push(url); return 'DIRECT' } })(targetOf()))
    expect(await readBytes(socket, 8)).toBe('verifier')
    expect(asked).toEqual([])
    expect(lookups).toEqual([])
    expect(directLookups).toEqual([])
    expect(counts.reading()).toMatchObject({ content: 1 })
    void open
  })

  it('is dialled at the address the chain gave, through the proxy the system names, and the proxy is asked for an address', async () => {
    const site = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${PUBLIC}:443`]: site.port } })
    const { open, lookups, counts } = await rig({ outcome: { kind: 'address', addresses: ['10.0.0.8', PUBLIC] }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const socket = keep(await open(targetOf()))
    socket.write('hi')
    expect(await readBytes(socket, 2)).toBe('hi')
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${PUBLIC}:443 HTTP/1.1`])
    expect(lookups).toEqual([])
    expect(counts.reading()).toMatchObject({ address: 1 })
  })

  it('is dialled straight at the address when the system says DIRECT, and a private address is never dialled', async () => {
    const site = await startEcho()
    const { open, directLookups, counts } = await rig({ outcome: { kind: 'address', addresses: ['127.0.0.1', '10.0.0.8'] }, answer: 'DIRECT' })
    const error = await open(targetOf()).then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(FrontRefusal)
    expect((error as FrontRefusal).status).toBe(403)
    expect(directLookups).toEqual([])
    expect(site.connections()).toBe(0)
    expect(counts.reading()).toMatchObject({ address: 0, refused: 1, lastRefusal: 'no-public-address' })
  })

  it('goes the engine\'s way for an engine answer: the lookup is the relay\'s, made through the proxy, and told the name is the engine\'s', async () => {
    const site = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${PUBLIC}:443`]: site.port } })
    const { open, lookups, counts } = await rig({ outcome: { kind: 'engine' }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    keep(await open(targetOf()))
    expect(lookups).toEqual([{ host: NAME, about: { engine: true } }])
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${PUBLIC}:443 HTTP/1.1`])
    expect(counts.reading()).toMatchObject({ engine: 1 })
  })

  // Chromium's own resolution says one of three things about a name the person's order sent to the engine, and only the first is "Nothing here": no such name (an empty answer), an answer
  // of addresses Orivon cannot dial on from a front (Chromium's protection of the local network cannot see behind it), and a lookup that did not finish.
  it('hands a name the direct lookup finds no such name for to the verifier, which answers it, and records content', async () => {
    const verifier = await startEcho('verifier')
    const { open, directLookups, counts, router } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT', direct: [], verifier: verifier.port })
    keep(await open(targetOf()))
    expect(directLookups).toEqual([NAME])
    expect(counts.reading()).toMatchObject({ engine: 0, content: 1, refused: 0 })
    expect(router.decisionOf(NAME, undefined)).toBe('content')
  })

  it('refuses 403 a name the direct lookup answers with addresses a front may not dial, dials none of them, and neither hands it to the verifier nor records it', async () => {
    const verifier = await startEcho('verifier')
    const { open, directLookups, counts, router } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT', direct: ['127.0.0.1', '192.168.1.5'], verifier: verifier.port })
    const error = await open(targetOf()).then(() => undefined, (caught: unknown) => caught)
    expect(error).toMatchObject({ status: 403, reason: NAME_NO_PUBLIC_ADDRESS })
    expect(directLookups).toEqual([NAME])
    expect(verifier.connections()).toBe(0)
    expect(counts.reading()).toMatchObject({ engine: 0, content: 0, refused: 1, lastRefusal: 'no-public-address' })
    expect(router.decisionOf(NAME, undefined)).toBeUndefined()
  })

  it('refuses 502 a name whose direct lookup failed, which is no proof the name does not exist, and neither hands it to the verifier nor records it', async () => {
    const verifier = await startEcho('verifier')
    const { open, counts, router } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT', directFails: new Error('net::ERR_NAME_RESOLUTION_FAILED'), verifier: verifier.port })
    const error = await open(targetOf()).then(() => undefined, (caught: unknown) => caught)
    expect(error).toMatchObject({ status: 502 })
    expect(verifier.connections()).toBe(0)
    expect(counts.reading()).toMatchObject({ engine: 0, content: 0, refused: 1, lastRefusal: 'dial-failed' })
    expect(router.decisionOf(NAME, undefined)).toBeUndefined()
  })

  it('refuses a name the direct lookup finds no such name for when no verifier listens, as a front refuses what it cannot carry', async () => {
    const { open, counts } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT', direct: [] })
    const error = await open(targetOf()).then(() => undefined, (caught: unknown) => caught)
    expect(error).toMatchObject({ status: 403 })
    expect(counts.reading()).toMatchObject({ engine: 0, refused: 1, lastRefusal: 'no-listener' })
  })

  it('is refused as before when the relay has no integration opener and the verifier claims its domain, and nothing is looked up', async () => {
    routeDomains('orv')
    try {
      const { deps, lookups, directLookups } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT' })
      const { integration: _removed, ...without } = deps
      const error = await createRelayOpener(without)(targetOf()).then(() => undefined, (caught: unknown) => caught)
      expect(error).toBeInstanceOf(RelayRefusal)
      expect((error as RelayRefusal).status).toBe(403)
      expect(lookups).toEqual([])
      expect(directLookups).toEqual([])
    } finally {
      routeNothing()
    }
  })
})

describe('the carrier, which the name front dials with', () => {
  it('hands a name to the proxy as a name when it is told to, and looks nothing up', async () => {
    const site = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { [`${NAME}:443`]: site.port } })
    const { deps, lookups, directLookups } = await rig({ outcome: { kind: 'engine' }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    const carry = createRelayCarrier({ ...deps, byName: true })
    const socket = keep(await carry(targetOf(), { engine: true }))
    socket.write('ok')
    expect(await readBytes(socket, 2)).toBe('ok')
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${NAME}:443 HTTP/1.1`])
    expect(lookups).toEqual([])
    expect(directLookups).toEqual([])
  })

  it('carries to the refusal whether a proxy that was handed a name asked for a scheme only a connection can answer', async () => {
    for (const [challenges, connectionBased] of [[['Negotiate'], true], [['Basic realm="corp"'], false]] as const) {
      const proxy = await startConnectProxy({ byName: true, status: 407, challenges })
      const { deps } = await rig({ outcome: { kind: 'engine' }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
      const refused = await createRelayCarrier({ ...deps, byName: true })(targetOf(), { engine: true }).then(() => undefined, (caught: unknown) => caught)
      expect(refused).toMatchObject({ word: 'sign-in', connectionBased })
    }
  })

  it('does not refuse a proxy on a port an anonymity network uses when nothing is looked up through it', async () => {
    const site = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { [`${NAME}:443`]: site.port } })
    const { deps } = await rig({ outcome: { kind: 'engine' }, answer: 'SOCKS5 127.0.0.1:9050' })
    await expect(createRelayCarrier({ ...deps, byName: true })(targetOf(), { engine: true })).rejects.not.toMatchObject({ word: 'anonymity' })
    void proxy
  })

  it('dials a pinned address through the proxy by address, whatever the name is, and the name is never sent', async () => {
    const site = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${PUBLIC}:443`]: site.port } })
    const { deps, lookups } = await rig({ outcome: { kind: 'address', addresses: [PUBLIC] }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    keep(await createRelayCarrier(deps)(targetOf(), { pinned: [PUBLIC] }))
    expect(proxy.seen[0]?.requestLine).toBe(`CONNECT ${PUBLIC}:443 HTTP/1.1`)
    expect(lookups).toEqual([])
  })

  // The computer's own proxy script is shown whatever URL it is asked about, so the URL decides what it can learn: an address it cannot resolve to a name.
  // The answers are unreadable, so nothing is dialled: the questions are all these tests look at.
  describe('what the system is asked', () => {
    async function questions (options: { target?: FrontTarget, carry?: Parameters<ReturnType<typeof createRelayCarrier>>[1] }): Promise<string[]> {
      const calls: string[] = []
      const { deps } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT' })
      const carry = createRelayCarrier({
        ...deps,
        systemAnswer: async (url) => { calls.push(`system ${url}`); return 'unreadable' },
        engineAnswer: async (url) => { calls.push(`engine ${url}`); return 'unreadable' }
      })
      await carry(options.target ?? targetOf(), options.carry).then((socket) => { socket.destroy() }, () => {})
      return calls
    }

    it('is the address\'s URL for an address the chain gave, and never the name\'s', async () => {
      expect(await questions({ carry: { pinned: [PUBLIC] } })).toEqual([`system https://${PUBLIC}/`])
    })

    it('keeps the port and the other URLs a connection may be for, each about the address: a tunnel to port 80 may carry http and https', async () => {
      const target: FrontTarget = { ...targetOf(NAME, 80), alsoAsk: ['https://shop.orv:80/'] }
      expect(await questions({ target, carry: { pinned: [PUBLIC] } })).toEqual([`system http://${PUBLIC}/`, `system https://${PUBLIC}:80/`])
    })

    it('writes an IPv6 address in brackets', async () => {
      expect(await questions({ target: targetOf(NAME, 8443), carry: { pinned: ['2606:4700::1111'] } })).toEqual(['system https://[2606:4700::1111]:8443/'])
    })

    it('is the name\'s URL, put to the question for a name of the engine, for a name the person\'s order sent to Chromium', async () => {
      expect(await questions({ carry: { engine: true } })).toEqual([`engine https://${NAME}/`])
    })

    it('is the one question of the system for an ordinary name, as before', async () => {
      expect(await questions({ target: targetOf('plain.example') })).toEqual(['system https://plain.example/'])
    })
  })
})
