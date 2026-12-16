// The verifier host loading `bzz://` addresses and `.eth` names on Swarm through the package's own row: the reader (`createSwarmRow`, over a node the spec fakes) answers the host's calls as the browser's
// integration channel would, and the host serves, orders and reports what it mounted. Nothing here reaches a network.
import { request } from 'node:https'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { ROW_HANDLE, CLAIM_HANDLE, SWARM_ROW_ID, swarmOrder, swarmWorld } from '../../../packages/swarm/reader/tests/host-world.test-helpers.js'
import { DEFAULT_LOAD_ORDER } from '../../resolution/load-order.js'
import type { LoadMode, LoadRow } from '../../resolution/load-order.js'
import { ResolutionError } from '../../resolution/records.js'
import { referenceCid } from '../../../packages/swarm/library/reference.js'
import { TEST_KEY, TOPIC, fakeSwarm } from '../../../packages/swarm/library/tests/swarm.test-helpers.js'
import { ETH_PATHS, ETH_ROWS } from '../../tests/name-router.test-helpers.js'
import { buildFeedManifest, buildSite, legacyUpdate, ownerOf, signFeedUpdate } from '../../../../test/apps/swarm-gateway/encode.mjs'
import type { FromHost, HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const NODE = 'http://127.0.0.1:20123'
const GATEWAY = 'https://a.gateway'
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }
const OWNER = ownerOf(TEST_KEY)
const DOCUMENT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }

const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, namePaths: ETH_PATHS, nameResolvers: ETH_ROWS, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, fixtures: {}, ...overrides }
}

function deps (overrides: Partial<HostDeps> = {}): HostDeps & { posted: FromHost[] } {
  const posted: FromHost[] = []
  return {
    posted,
    fetch: async () => { throw new Error('the host reads nothing itself: the package row reads the node') },
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') },
    ...overrides
  }
}

async function get (port: number, host: string, path = '/', extra: Record<string, string> = {}): Promise<{ status: number, body: string, location?: string | undefined }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': `https://${host}`, ...extra } }, (res) => {
      let body = ''
      res.on('data', (c: Buffer) => { body += c.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body, ...(res.headers.location === undefined ? {} : { location: res.headers.location }) }) })
    }).on('error', reject).end()
  })
}

/** A site and two sites more, a feed that names the first and then the second, and a node over every chunk. */
async function world () {
  const chunks = new Map<string, Uint8Array>()
  const site = buildSite({ 'index.html': '<h1>on swarm</h1>', 'app.js': 'console.log(1)' }, chunks)
  const next = buildSite({ 'index.html': '<h1>newer</h1>' }, chunks)
  const feed = buildFeedManifest({ owner: OWNER, topic: TOPIC }, chunks)
  for (const [index, root] of [site, next].entries()) {
    const update = await signFeedUpdate({ privateKey: TEST_KEY, topic: TOPIC, index, wrapped: legacyUpdate(root) })
    chunks.set(update.address, update.chunk)
  }
  return { chunks, site, next, feed, swarm: fakeSwarm(chunks) }
}

/** The host over the package's row alone, the reader over `swarm` and woken by `wake`. */
async function hostOver (swarm: ReturnType<typeof fakeSwarm>, overrides: Partial<HostConfig> = {}, made = deps(), wake: () => Promise<void> = async () => {}, order: readonly LoadRow[] = swarmOrder()) {
  const reader = swarmWorld({ feedIndexes: { highest: () => undefined, record: () => {} }, wake, fetch: async (url, init) => await swarm.fetch(url, init) }, false, order)
  const host = await startHost(config({ ...reader.config, ...overrides }), { ...made, post: reader.post((message) => { made.posted.push(message) }) })
  reader.attach(host)
  running.push(host)
  return { host, posted: made.posted }
}

describe('startHost with the Swarm package\'s row', () => {
  it('serves a bzz:// address from its canonical origin, proven by the address, and checks every chunk', async () => {
    const { site, swarm } = await world()
    const { host } = await hostOver(swarm)
    const cid = referenceCid(site)
    expect(await get(host.port, 'bzz.orivon', `/${site}/`)).toMatchObject({ status: 301, location: `https://${cid}.bzz.orivon/` })
    expect(await get(host.port, `${cid}.bzz.orivon`)).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
    expect(await get(host.port, `${cid}.bzz.orivon`, '/app.js')).toEqual({ status: 200, body: 'console.log(1)' })
    // The page is judged under the identity the address names, whichever node sent the chunks.
    expect(await host.answer({ kind: 'provenance', host: `${cid}.bzz.orivon`, partition: `https://${cid}.bzz.orivon` })).toMatchObject({ root: { identity: `cid:${cid}` } })
  })

  it('serves nothing of an address whose chunk differs from what its address names', async () => {
    const { chunks, site, swarm } = await world()
    const carrying = [...chunks].find(([, chunk]) => Buffer.from(chunk).includes('<h1>on swarm</h1>'))
    if (carrying === undefined) throw new Error('no chunk of the fixture site carries its page')
    swarm.tamper(carrying[0])
    const { host } = await hostOver(swarm)
    const answered = await get(host.port, `${referenceCid(site)}.bzz.orivon`, '/', DOCUMENT)
    expect(answered.status).not.toBe(200)
    expect(answered.body).not.toContain('<h1>on swarm</h1>')
  })

  it('serves a fixture name whose contenthash is a feed and shows its newest update', async () => {
    const { feed, swarm } = await world()
    const { host } = await hostOver(swarm, { fixtures: { 'feed.eth': `bzz://${feed}` } })
    expect(await get(host.port, 'feed.eth')).toEqual({ status: 200, body: '<h1>newer</h1>' })
    // The name's record names the feed's reference, and that is the identity the page is judged under.
    expect(await host.answer({ kind: 'provenance', host: 'feed.eth', partition: 'https://feed.eth' })).toMatchObject({ root: { identity: `cid:${referenceCid(feed)}` }, pointers: [{ step: 'contenthash', provenance: { via: 'fixture' } }] })
  })

  it('carries the update a feed was followed to as the mount\'s version, and none for an address that is no feed, whose version is its own content', async () => {
    const { feed, next, site, swarm } = await world()
    const { host } = await hostOver(swarm, { fixtures: { 'feed.eth': `bzz://${feed}` } })
    await get(host.port, 'feed.eth')
    const followed = await host.answer({ kind: 'provenance', host: 'feed.eth', partition: 'https://feed.eth' })
    // The identity stays the feed's across its updates; the version is the update this mount read, and it is not the identity's own content.
    expect(followed).toMatchObject({ root: { identity: `cid:${referenceCid(feed)}` }, version: referenceCid(next) })
    const cid = referenceCid(site)
    await get(host.port, `${cid}.bzz.orivon`)
    const fixed = await host.answer({ kind: 'provenance', host: `${cid}.bzz.orivon`, partition: `https://${cid}.bzz.orivon` })
    expect(fixed).toMatchObject({ root: { identity: `cid:${cid}` } })
    expect(fixed).not.toHaveProperty('version')
  })

  it('reports a .eth name mounted from Swarm as a bzz name, and an address it serves as nothing', async () => {
    const { site, swarm } = await world()
    const { host, posted } = await hostOver(swarm, { fixtures: { 'swarm.eth': `bzz://${site}` } })
    expect((await get(host.port, `${referenceCid(site)}.bzz.orivon`)).status).toBe(200)
    expect(posted.filter((message) => message.type === 'name-scheme')).toEqual([])
    expect((await get(host.port, 'swarm.eth')).status).toBe(200)
    expect(posted.filter((message) => message.type === 'name-scheme')).toEqual([{ type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' }])
  })

  describe('when the node page must be woken', () => {
    it('wakes the node before it mounts, asks it for nothing until the wake is answered, and serves once it is', async () => {
      const { site, swarm } = await world()
      let ready: () => void = () => {}
      const woken = vi.fn(async () => await new Promise<void>((resolve) => { ready = resolve }))
      const { host } = await hostOver(swarm, {}, deps(), woken)
      const page = get(host.port, `${referenceCid(site)}.bzz.orivon`)
      await vi.waitFor(() => { expect(woken).toHaveBeenCalled() })
      expect(swarm.requests).toEqual([])
      ready()
      expect(await page).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
    })

    it('reports a .eth name as a bzz name as soon as Swarm is chosen for it, before the node is ready or any chunk is read', async () => {
      const { site, swarm } = await world()
      let ready: () => void = () => {}
      const woken = vi.fn(async () => await new Promise<void>((resolve) => { ready = resolve }))
      const { host, posted } = await hostOver(swarm, { fixtures: { 'swarm.eth': `bzz://${site}` } }, deps(), woken)
      const page = get(host.port, 'swarm.eth')
      await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' }) })
      expect(swarm.requests).toEqual([])
      ready()
      expect(await page).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
    })

    it('shows the node\'s reason in plain words, and asks the node for no chunk, when the node cannot start', async () => {
      const { site, swarm } = await world()
      const { host } = await hostOver(swarm, {}, deps(), async () => { throw new ResolutionError('unavailable', 'the Swarm node is not installed') })
      const answered = await get(host.port, `${referenceCid(site)}.bzz.orivon`)
      expect(answered.status).toBe(502)
      expect(answered.body).toContain('the Swarm node is not installed')
      expect(swarm.requests).toEqual([])
    })
  })

  describe('a name with an owner record on IPFS and a record on Swarm', () => {
    /** The package's two worlds in one host: IPFS's node cannot give the content, the Swarm node can, and each row's calls go to the reader that declared it. */
    async function recordsWorld (swarmMode: LoadMode = 'on') {
      const { site, swarm } = await world()
      const gw = fakeGateways(dag.blocks)
      gw.missing.add(NODE)
      const order: LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: NODE_ROW_ID, mode: 'on' }, { id: SWARM_ROW_ID, mode: swarmMode }, { id: GATEWAYS_ROW_ID, mode: 'ask' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }, ...DEFAULT_LOAD_ORDER.filter((each) => each.id === 'ipfs-node' || each.id === 'ipfs-gateways')]
      const ipfs = ipfsWorld({ fetch: gw.fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, order)
      const bzz = swarmWorld({ feedIndexes: { highest: () => undefined, record: () => {} }, wake: async () => {}, fetch: async (url, init) => await swarm.fetch(url, init) }, false, order)
      const made = deps()
      const forSwarm = (message: FromHost): boolean => message.type === 'protocol-call' && (message.row === ROW_HANDLE || message.row === CLAIM_HANDLE || (message.row === undefined && message.scheme === 'bzz'))
      const post = (message: FromHost): void => {
        if (message.type === 'protocol-cancel') { ipfs.post()(message); bzz.post()(message) } else if (message.type === 'protocol-call') (forSwarm(message) ? bzz : ipfs).post()(message)
        else made.post(message)
      }
      const host = await startHost(config({
        ...ipfs.config,
        protocolRows: [...(ipfs.config.protocolRows ?? []), ...(bzz.config.protocolRows ?? [])],
        protocolSchemes: [...(ipfs.config.protocolSchemes ?? []), ...(bzz.config.protocolSchemes ?? [])],
        loadOrder: order,
        fixtures: { 'records.eth': { contenthash: `ipfs://${dag.root.toString()}`, 'content.bzz': `bzz://${site}` } }
      }), { ...made, post })
      ipfs.attach(host)
      bzz.attach(host)
      running.push(host)
      return { host, swarm, gw, posted: made.posted }
    }

    it('loads from Swarm when the IPFS node cannot, at the name\'s own origin, and says which rows were tried', async () => {
      const { host, posted, gw } = await recordsWorld()
      expect(await get(host.port, 'records.eth', '/', DOCUMENT)).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
      expect(await host.answer({ kind: 'provenance', host: 'records.eth', partition: 'https://records.eth' })).toMatchObject({
        servedFrom: { source: SWARM_ROW_ID, record: 'bzz', failed: [{ source: NODE_ROW_ID, record: 'ipfs' }] }
      })
      expect(posted.filter((message) => message.type === 'name-scheme')).toEqual([{ type: 'name-scheme', host: 'records.eth', scheme: 'ipfs' }, { type: 'name-scheme', host: 'records.eth', scheme: 'bzz' }])
      // The node was asked on its own port and no gateway was, though the gateways row was in the order: it is set to Ask.
      expect(gw.requests.length).toBeGreaterThan(0)
      expect(gw.requests.every((url) => url.startsWith(`${NODE}/`))).toBe(true)
    })

    it('stops at the Swarm row when it asks, and offers it in its own words', async () => {
      const { host, swarm } = await recordsWorld('ask')
      const asked = await get(host.port, 'records.eth', '/', DOCUMENT)
      expect(asked.status).toBe(502)
      expect(/id="load-through-[^"]+"/.test(asked.body)).toBe(true)
      expect(asked.body).toContain('Load from Orivon&#39;s Swarm node once')
      expect(swarm.requests).toEqual([])
    })
  })
})

describe('the order the Swarm package\'s row is read in', () => {
  it('is left out of the walk while the person has it Off, so the node is never woken for it', async () => {
    const { site, swarm } = await world()
    const woken = vi.fn(async () => {})
    const { host } = await hostOver(swarm, { fixtures: { 'swarm.eth': `bzz://${site}` } }, deps(), woken, swarmOrder('off'))
    const answered = await get(host.port, 'swarm.eth', '/', DOCUMENT)
    expect(answered.status).not.toBe(200)
    expect(woken).not.toHaveBeenCalled()
    expect(swarm.requests).toEqual([])
  })
})
