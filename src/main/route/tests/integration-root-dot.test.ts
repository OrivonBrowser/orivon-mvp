// A name on the integration path written with the root dot (`name.eth.`) or with an empty label (`name.eth..x`) is another origin for the same name, and
// no list can name every count of dots. Nothing is mapped or bypassed for the spellings: every front that carries a name refuses them before the chain
// is asked or anything is dialled, in each of the four modes a session reaches a front by, and the checks that read a host by itself see the same names.

import { request as httpRequest } from 'node:http'
import { Socket } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { NAME_ROUTER, NameRouter } from '../../../protocols/name-router.js'
import type { NameGroup } from '../../../protocols/name-router.js'
import { DIRECT_ROUTE } from '../../../protocols/route-pace.js'
import { checkUrl } from '../../../protocols/verifier-host/url-fence.js'
import { isInternetHost, namesThisComputer } from '../../../protocols/verifier-host/light-client/server-address.js'
import { createNameFrontOpen } from '../../verifier/name-front.js'
import { createBridgeCounts } from '../bridge/bridge-counts.js'
import { createBridgeOpener } from '../bridge/bridge-opener.js'
import { createAskLimit } from '../ask-limit.js'
import { FrontRefusal, ROUTED_NAME_NOT_CARRIED, startRouteFront } from '../front.js'
import type { FrontTarget, RouteFront } from '../front.js'
import { createFrontCounts } from '../integration-counts.js'
import { createIntegrationOpener } from '../integration-opener.js'
import type { IntegrationShared } from '../integration-opener.js'
import { createRelayFailures } from '../name-relay/relay-failures.js'
import { createRelayOpener } from '../name-relay/relay-opener.js'
import { createTunnelIntegration } from '../tunnel-integration.js'

const DOMAINS = ['eth', 'fixturens', 'orivon']
const DOTS = ['.', '..', '...', '..x', '..x.']
const FENCE = { scheme: 'https', ports: ['443'] } as const
const group = (key: string): NameGroup => ({ key, rows: [{ kind: 'integration', id: `resolver${key}`, state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] })

const hosts = DOMAINS.flatMap((domain) => DOTS.map((dots) => `name.${domain}${dots}`)).concat(['a..eth', 'a..fixturens'])

/** What the chain was asked and what was dialled, for every mode at once: both must stay empty. */
function observed () {
  const router = new NameRouter()
  router.setGroups(DOMAINS.filter((domain) => domain !== 'orivon').map((domain) => group(`.${domain}`)))
  const asked: string[] = []
  const dialled: string[] = []
  const shared: IntegrationShared = {
    router,
    askOutcome: async (host) => { asked.push(host); return { kind: 'content' } },
    verifierPort: () => 4443,
    dialVerifier: async () => { dialled.push('verifier'); return new Socket() }
  }
  const provider: RouteProvider = { connect: async (host) => { dialled.push(`tunnel ${host}`); return new Socket() } }
  const common = {
    systemAnswer: async (url: string) => { dialled.push(`system ${url}`); return 'DIRECT' },
    engineAnswer: async (url: string) => { dialled.push(`system ${url}`); return 'DIRECT' },
    lookupDirect: async (host: string) => { dialled.push(`lookup ${host}`); return [] }
  }
  return { router, shared, asked, dialled, provider, common }
}

const target = (host: string): FrontTarget => ({ host, port: 443, url: `https://${host}/`, signal: new AbortController().signal })

async function refused (attempt: Promise<unknown>): Promise<FrontRefusal> {
  const error = await attempt.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(FrontRefusal)
  return error as FrontRefusal
}

const fronts: RouteFront[] = []
afterAll(async () => { for (const front of fronts) await front.close() })

describe('a root-dot spelling of a name on the integration path, in each mode', () => {
  it('is refused by the opener every front shares, with the words of a name no route carries, before the chain is asked', async () => {
    const { shared, asked, dialled } = observed()
    const open = createIntegrationOpener(shared)
    const counts = createFrontCounts('name')
    for (const host of hosts) {
      const reason = await refused(open(target(host), { counts, pace: DIRECT_ROUTE, tunnel: undefined, asks: createAskLimit(), dialAddress: async () => new Socket(), dialEngine: async () => new Socket() }))
      expect(reason.reason, host).toBe(ROUTED_NAME_NOT_CARRIED)
    }
    expect({ asked, dialled }).toEqual({ asked: [], dialled: [] })
    expect(counts.reading().lastRefusal).toBe('spelling')
  })

  it('is refused through a tunnel\'s front, which asks nobody and dials nothing', async () => {
    const { shared, asked, dialled, provider } = observed()
    const open = createTunnelIntegration(shared, createFrontCounts('tunnel'))(() => provider, undefined)
    for (const host of hosts) await refused(open(target(host)))
    expect({ asked, dialled }).toEqual({ asked: [], dialled: [] })
  })

  it('is refused through the name front, which a session on a composed script or a copy of the rules reaches', async () => {
    const { shared, asked, dialled, common } = observed()
    const open = createNameFrontOpen({ shared, ...common, counts: createFrontCounts('name') })
    for (const host of hosts) await refused(open(target(host)))
    expect({ asked, dialled }).toEqual({ asked: [], dialled: [] })
  })

  it('is refused through the bridge, which asks the computer\'s own road nothing about it either', async () => {
    const { shared, router, asked, dialled, common } = observed()
    const counts = createBridgeCounts(() => true)
    const open = createBridgeOpener({
      pathOf: (host) => router.pathOf(host),
      integration: createNameFrontOpen({ shared, ...common, counts: counts.front }),
      ordinary: async (ordinary) => { dialled.push(`ordinary ${ordinary.host}`); return new Socket() },
      onSignIn: () => {},
      counts
    })
    for (const host of hosts) await refused(open(target(host)))
    expect({ asked, dialled }).toEqual({ asked: [], dialled: [] })
  })

  it('is refused through the name relay, which looks no name up and asks the computer nothing for it', async () => {
    const { shared, router, asked, dialled, common } = observed()
    const counts = createFrontCounts('relay')
    const open = createRelayOpener({
      ...common,
      lookup: async (host) => { dialled.push(`lookup ${host}`); return { addresses: [] } },
      drop: () => {},
      failures: createRelayFailures(),
      integration: { open: createIntegrationOpener(shared), counts, pace: DIRECT_ROUTE, asks: createAskLimit(), router }
    })
    for (const host of hosts) await refused(open(target(host)))
    expect({ asked, dialled }).toEqual({ asked: [], dialled: [] })
  })

  it('is refused by the loopback front before its route is asked, whatever the count of dots', async () => {
    const { router, provider, dialled } = observed()
    const front = await startRouteFront({ provider: () => provider, pathOf: (host) => router.pathOf(host), secret: 'root-dot-secret' })
    fronts.push(front)
    const authorisation = `Basic ${Buffer.from(`${front.username}:${front.secret}`).toString('base64')}`
    const status = async (host: string): Promise<number> => await new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port: front.port, method: 'GET', path: `http://${host}/`, headers: { host, 'proxy-authorization': authorisation } }, (res) => { res.resume(); resolve(res.statusCode ?? 0) })
      req.on('error', reject)
      req.end()
    })
    for (const host of hosts) expect(await status(host), host).toBe(403)
    expect(dialled).toEqual([])
  })
})

describe('the checks that read a host by itself', () => {
  beforeAll(() => { NAME_ROUTER.setGroups(DOMAINS.map((domain) => group(`.${domain}`))) })
  afterAll(() => { NAME_ROUTER.setGroups([]) })

  it('fence the verifier host\'s fetches from every spelling and keep them out of the servers the person may type', async () => {
    for (const host of hosts) {
      const asked: string[] = []
      const check = await checkUrl(`https://${host}/x`, { resolveHost: async (name) => { asked.push(name); return ['93.184.216.34'] } }, FENCE)
      expect(check, host).toMatchObject({ ok: false })
      expect(asked, host).toEqual([])
      expect(namesThisComputer(host), host).toBe(true)
    }
    expect(isInternetHost('name.fixturens.')).toBe(false)
  })
})
