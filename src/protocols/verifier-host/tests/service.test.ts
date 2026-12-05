import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:https'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { FromHost, HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import { startProtocols } from '../protocols.js'
import { NAMES } from '../names-rows.js'
import { NO_SCHEME_READS } from '../scheme-row.js'
import type { SchemeReads } from '../scheme-row.js'
import type { NameRecord } from '../../resolution/records.js'
import { partitionStoreKey } from '../partition-key.js'
import { chunkStoreKeys } from '../swarm-chunk-sites.js'
import { DEFAULT_LOAD_ORDER, setMode, withIpfsSource } from '../../resolution/load-order.js'
import { BUILTIN_PROTOCOLS } from '../../builtin.js'
import type { HostDeps, RunningHost } from '../service.js'
import { referenceCid } from '../../swarm/reference.js'
import { TEST_KEY, TOPIC, fakeSwarm } from '../../swarm/tests/swarm.test-helpers.js'
import { buildFeedManifest, buildSite, legacyUpdate, ownerOf, signFeedUpdate } from '../../../../test/apps/swarm-gateway/encode.mjs'
import { ETH_OG_PATHS, ETH_PATHS, ETH_ROWS } from '../../tests/name-router.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, namePaths: ETH_PATHS, nameResolvers: ETH_ROWS, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [GATEWAY], swarmFeedIndexes: {}, fixtures: { 'fixture.eth': `ipfs://${dag.root.toString()}` }, ...overrides }
}

function deps (overrides: Partial<HostDeps> = {}): HostDeps & { posted: FromHost[] } {
  const posted: FromHost[] = []
  const gw = fakeGateways(dag.blocks)
  return {
    posted,
    fetch: async (url, init) => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }),
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test -- config().unproxiedGateways is empty') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') },
    ...overrides
  }
}

async function get (port: number, host: string, path = '/', partition = `https://${host}`, extra: Record<string, string> = {}): Promise<{ status: number, body: string, location?: string | undefined }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': partition, ...extra } }, (res) => {
      let body = ''
      res.on('data', (c: Buffer) => { body += c.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body, ...(res.headers.location === undefined ? {} : { location: res.headers.location }) }) })
    }).on('error', reject).end()
  })
}

/** A host whose `.eth` row, the ENS package's, is asked through main for a name no fixture holds and finds nothing for it. */
async function startWithNothingFound (overrides: Partial<HostConfig>, d: HostDeps): Promise<RunningHost> {
  let started: RunningHost | undefined
  const post = d.post
  const host = await startHost(config(overrides), { ...d, post: (message) => { post(message); if (message.type === 'code-call' && message.code.startsWith('NAMES_')) queueMicrotask(() => { started?.codeReply({ type: 'code-reply', id: message.id, ok: true, value: { ownerDefault: null, records: [] } }) }) } })
  started = host
  return host
}

/** A host whose `.eth` row, the ENS package's, is asked through main for a name no fixture holds and cannot answer: main says `unavailable`, as it does when no Ethereum node can be read. */
async function startWithRowFailing (overrides: Partial<HostConfig>, d: HostDeps): Promise<RunningHost> {
  let started: RunningHost | undefined
  const post = d.post
  const host = await startHost(config(overrides), { ...d, post: (message) => { post(message); if (message.type === 'code-call') queueMicrotask(() => { started?.codeReply({ type: 'code-reply', id: message.id, ok: false, code: 'unavailable' }) }) } })
  started = host
  return host
}

describe('startHost with Swarm', () => {
  const ENDPOINT = 'https://swarm.endpoint'
  const OWNER = ownerOf(TEST_KEY)

  async function swarmWorld () {
    const chunks = new Map<string, Uint8Array>()
    const site = buildSite({ 'index.html': '<h1>on swarm</h1>', 'app.js': 'console.log(1)' }, chunks)
    const next = buildSite({ 'index.html': '<h1>newer</h1>' }, chunks)
    const feed = buildFeedManifest({ owner: OWNER, topic: TOPIC }, chunks)
    for (const [index, root] of [site, next].entries()) {
      const update = await signFeedUpdate({ privateKey: TEST_KEY, topic: TOPIC, index, wrapped: legacyUpdate(root) })
      chunks.set(update.address, update.chunk)
    }
    const swarm = fakeSwarm(chunks)
    return { site, next, feed, swarm }
  }

  it('serves a bzz:// address from its canonical origin, proven by the address, and checks every chunk', async () => {
    const { site, swarm } = await swarmWorld()
    const host = await startHost(config({ swarmEndpoints: [ENDPOINT] }), deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) }))
    running.push(host)
    const cid = referenceCid(site)
    expect(await get(host.port, 'bzz.orivon', `/${site}/`)).toMatchObject({ status: 301, location: `https://${cid}.bzz.orivon/` })
    expect(await get(host.port, `${cid}.bzz.orivon`)).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
    expect(await get(host.port, `${cid}.bzz.orivon`, '/app.js')).toEqual({ status: 200, body: 'console.log(1)' })
    const provenance = await host.answer({ kind: 'provenance', host: `${cid}.bzz.orivon`, partition: `https://${cid}.bzz.orivon` })
    expect(provenance).toMatchObject({ resolver: 'bzz-address', root: { kind: 'swarm', cid }, pointers: [{ step: 'contenthash', provenance: { via: 'address' } }], ddoc: { status: 'met' } })
  })

  it('serves a fixture name whose contenthash is a feed, shows its newest update and reports the index it found', async () => {
    const { feed, next, swarm } = await swarmWorld()
    const posted: FromHost[] = []
    const host = await startHost(
      config({ swarmEndpoints: [ENDPOINT], fixtures: { 'feed.eth': `bzz://${feed}` } }),
      { ...deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) }), post: (message) => { posted.push(message) } }
    )
    running.push(host)
    expect(await get(host.port, 'feed.eth')).toEqual({ status: 200, body: '<h1>newer</h1>' })
    const provenance = await host.answer({ kind: 'provenance', host: 'feed.eth', partition: 'https://feed.eth' })
    expect(provenance).toMatchObject({ root: { kind: 'swarm', cid: referenceCid(next) }, pointers: [{ step: 'contenthash' }, { step: 'swarm-feed', index: 1n }] })
    expect(posted).toContainEqual({ type: 'swarm-feed-index', feed: `${OWNER}/${TOPIC}`, index: '1' })
  })

  it('reports a .eth name mounted from Swarm as a bzz name, and an address it serves as nothing', async () => {
    const { site, swarm } = await swarmWorld()
    const posted: FromHost[] = []
    const host = await startHost(
      config({ swarmEndpoints: [ENDPOINT], fixtures: { 'swarm.eth': `bzz://${site}` } }),
      { ...deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) }), post: (message) => { posted.push(message) } }
    )
    running.push(host)
    const cid = referenceCid(site)
    expect((await get(host.port, `${cid}.bzz.orivon`)).status).toBe(200)
    expect(posted.filter((message) => message.type === 'name-scheme')).toEqual([])
    expect((await get(host.port, 'swarm.eth')).status).toBe(200)
    expect(posted.filter((message) => message.type === 'name-scheme')).toEqual([{ type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' }])
  })

  it('does not fall back to an older update than an earlier run saw', async () => {
    const { feed, swarm } = await swarmWorld()
    const host = await startHost(
      config({ swarmEndpoints: [ENDPOINT], swarmFeedIndexes: { [`${OWNER}/${TOPIC}`]: '9' }, fixtures: { 'feed.eth': `bzz://${feed}` } }),
      deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
    )
    running.push(host)
    expect((await get(host.port, 'feed.eth')).status).toBe(502)
  })

  describe('a name with an owner record on IPFS and a record on Swarm', () => {
    const NODE_CONFIG = { endpoint: 'http://127.0.0.1:20123', partitionSalt: 'ab'.repeat(32), lookupService: true }

    async function recordsWorld (loadOrder?: HostConfig['loadOrder']) {
      const { site, swarm } = await swarmWorld()
      const world = deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
      const host = await startHost(config({ ipfsNode: NODE_CONFIG, swarmEndpoints: [ENDPOINT], ...(loadOrder === undefined ? {} : { loadOrder }), fixtures: { 'records.eth': { contenthash: `ipfs://${dag.root.toString()}`, 'content.bzz': `bzz://${site}` } } }), world)
      running.push(host)
      return { host, swarm, posted: world.posted }
    }

    it('loads from Swarm when the IPFS node cannot, at the name\'s own origin, and says which rows were tried', async () => {
      const { host, posted } = await recordsWorld()
      const page = get(host.port, 'records.eth', '/', undefined, DOCUMENT)
      await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
      host.node({ type: 'node', node: 'ipfs-node', state: 'off', reason: 'a proxy is configured' })
      expect(await page).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
      expect(await host.answer({ kind: 'provenance', host: 'records.eth', partition: 'https://records.eth' })).toMatchObject({
        servedFrom: { source: 'swarm-node', record: 'bzz', failed: [{ source: 'ipfs-node', record: 'ipfs' }] }
      })
      expect(posted.filter((message) => message.type === 'name-scheme')).toEqual([{ type: 'name-scheme', host: 'records.eth', scheme: 'ipfs' }, { type: 'name-scheme', host: 'records.eth', scheme: 'bzz' }])
    })

    it('stops at the Swarm row when it asks, and offers it in its own words', async () => {
      const { host, swarm, posted } = await recordsWorld(setMode(DEFAULT_LOAD_ORDER, 'swarm-node', 'ask'))
      const page = get(host.port, 'records.eth', '/', undefined, DOCUMENT)
      await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
      host.node({ type: 'node', node: 'ipfs-node', state: 'off', reason: 'a proxy is configured' })
      const asked = await page
      expect(asked.status).toBe(502)
      expect(asked.body).toContain('id="load-through-swarm-node"')
      expect(swarm.requests).toEqual([])
    })
  })

  describe('when the endpoint is the node Orivon runs', () => {
    it('asks main for the node before it mounts, and serves once main says it is ready', async () => {
      const { site, swarm } = await swarmWorld()
      const world = deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
      const { posted } = world
      const host = await startHost(config({ swarmEndpoints: [ENDPOINT], swarmNode: true }), world)
      running.push(host)
      const cid = referenceCid(site)
      const page = get(host.port, `${cid}.bzz.orivon`)
      await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'swarm-node' }) })
      expect(swarm.requests).toEqual([])
      host.node({ type: 'node', node: 'swarm-node', state: 'ready' })
      expect(await page).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
    })

    it('reports a .eth name as a bzz name as soon as Swarm is chosen for it, before the node is ready or any chunk is read', async () => {
      const { site, swarm } = await swarmWorld()
      const world = deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
      const { posted } = world
      const host = await startHost(config({ swarmEndpoints: [ENDPOINT], swarmNode: true, fixtures: { 'swarm.eth': `bzz://${site}` } }), world)
      running.push(host)
      const page = get(host.port, 'swarm.eth')
      await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' }) })
      expect(swarm.requests).toEqual([])
      host.node({ type: 'node', node: 'swarm-node', state: 'ready' })
      expect(await page).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
    })

    it('shows the reason in plain words, and asks no endpoint, when main says the node is off', async () => {
      const { site, swarm } = await swarmWorld()
      const world = deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
      const { posted } = world
      const host = await startHost(config({ swarmEndpoints: [ENDPOINT], swarmNode: true }), world)
      running.push(host)
      const page = get(host.port, `${referenceCid(site)}.bzz.orivon`)
      await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'swarm-node' }) })
      host.node({ type: 'node', node: 'swarm-node', state: 'off', reason: 'the Swarm node is not installed' })
      const answered = await page
      expect(answered.status).toBe(502)
      expect(answered.body).toContain('the Swarm node is not installed')
      expect(swarm.requests).toEqual([])
    })

    describe('a site kept on disk by an earlier run', () => {
      const SALT = 'cd'.repeat(32)
      let dir: string
      beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-kept-site-')) })
      afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

      /** Loads a site once, with the node ready, and gives the store time to write what it read. */
      async function keptOnce () {
        const { site, swarm } = await swarmWorld()
        const world = deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
        const host = await startHost(config({ swarmEndpoints: [ENDPOINT], swarmNode: true, swarmChunks: { dir, salt: SALT } }), world)
        running.push(host)
        const page = get(host.port, `${referenceCid(site)}.bzz.orivon`)
        await vi.waitFor(() => { expect(world.posted).toContainEqual({ type: 'node-wanted', node: 'swarm-node' }) })
        host.node({ type: 'node', node: 'swarm-node', state: 'ready' })
        expect(await page).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
        await new Promise((resolve) => setTimeout(resolve, 600))
        swarm.requests.length = 0
        return { site, swarm }
      }

      it('opens after a restart while the node has not answered, asking main for the node and no endpoint for a chunk', async () => {
        const { site, swarm } = await keptOnce()
        const world = deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
        const host = await startHost(config({ swarmEndpoints: [ENDPOINT], swarmNode: true, swarmChunks: { dir, salt: SALT } }), world)
        running.push(host)
        expect(await get(host.port, `${referenceCid(site)}.bzz.orivon`)).toEqual({ status: 200, body: '<h1>on swarm</h1>' })
        expect(world.posted).toContainEqual({ type: 'node-wanted', node: 'swarm-node' })
        expect(swarm.requests).toEqual([])
      })

      it('is held for the node\'s answer when the person has switched Swarm off, and refused with its words', async () => {
        const { site, swarm } = await keptOnce()
        const world = deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
        const host = await startHost(config({ swarmEndpoints: [ENDPOINT], swarmNode: true, swarmSwitchedOff: true, swarmChunks: { dir, salt: SALT } }), world)
        running.push(host)
        const page = get(host.port, `${referenceCid(site)}.bzz.orivon`)
        await vi.waitFor(() => { expect(world.posted).toContainEqual({ type: 'node-wanted', node: 'swarm-node' }) })
        expect(await Promise.race([page.then(() => 'answered'), new Promise((resolve) => setTimeout(() => { resolve('held') }, 200))])).toBe('held')
        host.node({ type: 'node', node: 'swarm-node', state: 'off', reason: 'Swarm is switched off' })
        const answered = await page
        expect(answered.status).toBe(502)
        expect(answered.body).toContain('Swarm is switched off')
        expect(swarm.requests).toEqual([])
      })
    })

    it('never asks main for a node when the endpoint is not one', async () => {
      const { site, swarm } = await swarmWorld()
      const world = deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) })
      const { posted } = world
      const host = await startHost(config({ swarmEndpoints: [ENDPOINT] }), world)
      running.push(host)
      expect((await get(host.port, `${referenceCid(site)}.bzz.orivon`)).status).toBe(200)
      expect(posted).not.toContainEqual({ type: 'node-wanted', node: 'swarm-node' })
    })
  })
})

/** A page the person is looking at, and a link on it that the person pressed. */
const DOCUMENT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const PRESS = { 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1' }

describe('startHost with the Swarm chunk store', () => {
  const ENDPOINT = 'https://swarm.endpoint'
  const SALT = 'ab'.repeat(32)
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

  /** A host that reads Swarm from `chunks` and keeps what it reads in `dir`. */
  async function hostOver (dir: string, chunks: Map<string, Uint8Array>): Promise<RunningHost> {
    const swarm = fakeSwarm(chunks)
    const host = await startHost(config({ swarmEndpoints: [ENDPOINT], swarmChunks: { dir, salt: SALT } }), deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) }))
    running.push(host)
    return host
  }

  it('serves a site from disk after the node is gone, and from nowhere once the shell asked it to forget the site\'s partition', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-service-chunks-'))
    dirs.push(dir)
    const chunks = new Map<string, Uint8Array>()
    const cid = referenceCid(buildSite({ 'index.html': '<h1>kept</h1>' }, chunks))
    const name = `${cid}.bzz.orivon`
    const partition = `https://${name}`

    expect(await get((await hostOver(dir, chunks)).port, name), 'read from the node').toEqual({ status: 200, body: '<h1>kept</h1>' })
    await new Promise((resolve) => setTimeout(resolve, 400))
    const offline = await hostOver(dir, new Map())
    expect(await get(offline.port, name), 'kept on disk').toEqual({ status: 200, body: '<h1>kept</h1>' })

    const reply = await offline.answer({ kind: 'swarm-forget', sites: chunkStoreKeys(SALT, partition) })
    expect(reply).toEqual({ removed: expect.any(Number) })
    expect((reply as { removed: number }).removed).toBeGreaterThan(0)
    const forgotten = await hostOver(dir, new Map())
    expect((await get(forgotten.port, name)).status, 'nothing kept').not.toBe(200)
  })

  it('refuses a list of more partitions than a request may carry, and a key that is no partition\'s', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-service-chunks-'))
    dirs.push(dir)
    const host = await hostOver(dir, new Map())
    await expect(host.answer({ kind: 'swarm-forget', sites: Array.from({ length: 257 }, () => chunkStoreKeys(SALT, 'x')[0]!) })).rejects.toThrow(/at once/)
    await expect(host.answer({ kind: 'swarm-forget', sites: ['https://one.example'] })).rejects.toThrow(/partition key/)
  })

  it('forgets a name it holds nothing for, and refuses what is not a host name', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect(await host.answer({ kind: 'name-forget', host: 'site.eth' })).toEqual({ forgotten: 0 })
    await expect(host.answer({ kind: 'name-forget', host: '' })).rejects.toThrow(/host name/)
    await expect(host.answer({ kind: 'name-forget', host: `${'a'.repeat(254)}.eth` })).rejects.toThrow(/host name/)
  })

  it('has nothing to forget when the profile keeps no chunks', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect(await host.answer({ kind: 'swarm-forget', sites: chunkStoreKeys(SALT, 'https://one.example') })).toEqual({ removed: 0 })
  })
})

describe('startHost with the IPFS node', () => {
  const NODE = 'http://127.0.0.1:20123'
  const SALT = 'ab'.repeat(32)
  const NODE_CONFIG = { endpoint: NODE, partitionSalt: SALT, lookupService: true }

  function world () {
    const gw = fakeGateways(dag.blocks)
    const made = deps({ fetch: async (url, init) => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }) })
    return { gw, made, posted: made.posted }
  }

  const provenanceOf = async (host: RunningHost): Promise<unknown> => await host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://fixture.eth' })

  it('asks main for the node first, reads only the node once it is ready, and says so', async () => {
    const { gw, made, posted } = world()
    const host = await startHost(config({ ipfsNode: NODE_CONFIG }), made)
    running.push(host)
    const page = get(host.port, 'fixture.eth')
    await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
    expect(gw.requests).toEqual([])
    host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
    expect(await page).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(gw.requests.length).toBeGreaterThan(0)
    expect(gw.requests.every((url) => url.startsWith(`${NODE}/`))).toBe(true)
    expect(await provenanceOf(host)).toMatchObject({ servedFrom: { source: 'ipfs-node', record: 'ipfs', checks: 'verified' }, rows: [{ row: 'ipfs-node', record: 'ipfs' }] })
  })

  it('reads no gateway, and offers one, when the node cannot run; the person\'s yes loads this site through them and says why', async () => {
    const { gw, made, posted } = world()
    const host = await startHost(config({ ipfsNode: NODE_CONFIG }), made)
    running.push(host)
    const page = get(host.port, 'fixture.eth', '/', undefined, DOCUMENT)
    await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'off', reason: 'a proxy is configured' })
    const refused = await page
    expect(refused.status).toBe(502)
    expect(refused.body).toContain('a proxy is configured')
    expect(refused.body).toContain('Load through public gateways')
    expect(gw.requests).toEqual([])
    const href = /id="load-through-gateways" href="([^"]+)"/.exec(refused.body)?.[1]?.replaceAll('&#38;', '&')
    expect(href).toMatch(/^\/\.orivon\/load-through\?source=ipfs-gateways&token=/)
    const accepted = await get(host.port, 'fixture.eth', href, undefined, { ...PRESS })
    expect(accepted).toMatchObject({ status: 303, location: '/' })
    // The way back is a path on this site and nothing else: another host, a backslash and the host's own paths all come back to the root.
    const token = /token=([^&]+)/.exec(href ?? '')?.[1] ?? ''
    for (const to of ['//evil.example/', '/\\evil.example', '/.orivon/load-through', 'https://evil.example/']) {
      const back = await get(host.port, 'fixture.eth', `/.orivon/load-through?source=ipfs-gateways&token=${token}&to=${encodeURIComponent(to)}`, undefined, { ...PRESS })
      expect(back).toMatchObject({ status: 303, location: '/' })
    }
    // The press asked for the gateways: the load that follows reads them at once, without asking the node again.
    const again = get(host.port, 'fixture.eth', '/', undefined, DOCUMENT)
    expect(await again).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(gw.requests.every((url) => url.startsWith(`${GATEWAY}/`))).toBe(true)
    expect(await provenanceOf(host)).toMatchObject({ servedFrom: { source: 'ipfs-gateways', reason: expect.stringContaining('through public gateways after your node could not serve it') } })
    // The page's own files are read from the site that was loaded, without asking again.
    expect((await get(host.port, 'fixture.eth', '/index.html')).status).toBe(200)
    // The yes was for that load: the next page load of the site asks again.
    const asks = posted.filter((message) => message.type === 'node-wanted').length
    const next = get(host.port, 'fixture.eth', '/', undefined, DOCUMENT)
    await vi.waitFor(() => { expect(posted.filter((message) => message.type === 'node-wanted').length).toBeGreaterThan(asks) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'off', reason: 'a proxy is configured' })
    const asked = await next
    expect(asked.status).toBe(502)
    expect(asked.body).toContain('Load through public gateways')
  })

  it('offers the gateways too when the node served the site\'s root and then could not give its page', async () => {
    const gw = fakeGateways(dag.blocks)
    const posted: FromHost[] = []
    const made = deps({
      post: (message) => { posted.push(message) },
      // The node has the root block and nothing under it.
      fetch: async (url, init) => url.includes(dag.root.toString()) ? await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }) : new Response('not here', { status: 404 })
    })
    const host = await startHost(config({ ipfsNode: { ...NODE_CONFIG, retryWaitMs: 20 } }), made)
    running.push(host)
    const page = get(host.port, 'fixture.eth', '/', undefined, DOCUMENT)
    await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
    const answer = await page
    expect(answer.status).toBeGreaterThanOrEqual(404)
    expect(answer.body).toContain('Load through public gateways')
  })

  it('does not take one site\'s yes for another site\'s load, nor a yes without the page\'s own token', async () => {
    const { gw, made, posted } = world()
    const host = await startHost(config({ ipfsNode: NODE_CONFIG }), made)
    running.push(host)
    const first = get(host.port, 'fixture.eth', '/', undefined, DOCUMENT)
    await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'off', reason: 'off' })
    const href = /id="load-through-gateways" href="([^"]+)"/.exec((await first).body)?.[1]?.replaceAll('&#38;', '&') ?? ''
    // The token is for this site's page: another page cannot use it, and a request that is not a navigation cannot follow it.
    expect((await get(host.port, 'fixture.eth', href, 'https://other.eth', { ...PRESS })).status).toBe(403)
    expect((await get(host.port, 'fixture.eth', href)).status).toBe(403)
    // A navigation the person did not start (a script's) is refused even with the page's own token.
    expect((await get(host.port, 'fixture.eth', href, undefined, { 'sec-fetch-mode': 'navigate' })).status).toBe(403)
    expect((await get(host.port, 'fixture.eth', '/.orivon/load-through?source=ipfs-gateways&token=forged', undefined, { ...PRESS })).status).toBe(403)
    const asks = posted.filter((message) => message.type === 'node-wanted').length
    const other = get(host.port, 'fixture.eth', '/', 'https://other.eth', DOCUMENT)
    await vi.waitFor(() => { expect(posted.filter((message) => message.type === 'node-wanted').length).toBeGreaterThan(asks) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'off', reason: 'off' })
    expect((await other).status).toBe(502)
    expect(gw.requests).toEqual([])
  })

  it('follows a new load order from the next load: the page is read from the source the order now puts first, with no restart', async () => {
    const { gw, made, posted } = world()
    const host = await startHost(config({ ipfsNode: NODE_CONFIG }), made)
    running.push(host)
    host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
    expect((await get(host.port, 'fixture.eth')).status).toBe(200)
    expect(gw.requests.every((url) => url.startsWith(`${NODE}/`))).toBe(true)
    gw.requests.length = 0
    host.loadOrder(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways'))
    expect((await get(host.port, 'fixture.eth')).status).toBe(200)
    expect(gw.requests.length).toBeGreaterThan(0)
    expect(gw.requests.every((url) => url.startsWith(`${GATEWAY}/`))).toBe(true)
    expect(await provenanceOf(host)).toMatchObject({ servedFrom: { source: 'ipfs-gateways' } })
    expect(posted.filter((message) => message.type === 'node-wanted')).toHaveLength(1)
  })

  it('reads the order the config gives at start', async () => {
    const { gw, made } = world()
    const host = await startHost(config({ ipfsNode: NODE_CONFIG, loadOrder: withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways') }), made)
    running.push(host)
    expect((await get(host.port, 'fixture.eth')).status).toBe(200)
    expect(gw.requests.every((url) => url.startsWith(`${GATEWAY}/`))).toBe(true)
  })

  it('asks for a yes before the gateways when the order has them set to Ask, and for no other row', async () => {
    const { gw, made, posted } = world()
    const host = await startHost(config({ ipfsNode: NODE_CONFIG, loadOrder: setMode(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'off'), 'ipfs-gateways', 'ask') }), made)
    running.push(host)
    const refused = await get(host.port, 'fixture.eth', '/', undefined, DOCUMENT)
    expect(refused.status).toBe(502)
    expect(refused.body).toContain('Load through public gateways')
    expect(gw.requests).toEqual([])
    expect(posted).not.toContainEqual({ type: 'node-wanted', node: 'ipfs-node' })
  })

  it('reads from the gateways, as before, when no node is chosen, and never asks for one', async () => {
    const { gw, made, posted } = world()
    const host = await startHost(config(), made)
    running.push(host)
    expect((await get(host.port, 'fixture.eth')).status).toBe(200)
    expect(posted).not.toContainEqual({ type: 'node-wanted', node: 'ipfs-node' })
    expect(gw.requests.every((url) => url.startsWith(`${GATEWAY}/`))).toBe(true)
    expect(await provenanceOf(host)).toMatchObject({ servedFrom: { source: 'ipfs-gateways' } })
    expect(await provenanceOf(host)).not.toHaveProperty('servedFrom.reason')
  })
})

describe('startHost with the IPFS node, one store for every site', () => {
  const NODE = 'http://127.0.0.1:20123'
  const SALT = 'ab'.repeat(32)
  const ASKED_FOR = (partition: string): string => partitionStoreKey(SALT, partition)

  /** Every request the node got, with the partition header it carried. */
  function recording () {
    const gw = fakeGateways(dag.blocks)
    const asked: Array<{ url: string, header: string | undefined }> = []
    const made = deps({
      fetch: async (url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>
        asked.push({ url, header: headers['x-orivon-partition'] })
        return await gw.fetch(url, { headers, signal: init?.signal ?? new AbortController().signal })
      }
    })
    return { asked, made }
  }

  async function started () {
    const { asked, made } = recording()
    const host = await startHost(config({ ipfsNode: { endpoint: NODE, partitionSalt: SALT, lookupService: true } }), made)
    running.push(host)
    host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
    return { asked, host }
  }

  it('keys each partition\'s reads by a hash of the salt and the partition, never the origin itself', async () => {
    const { asked, host } = await started()
    expect((await get(host.port, 'fixture.eth', '/', 'https://target.eth')).status).toBe(200)
    const keys = new Set(asked.map((request) => request.header))
    expect(keys).toEqual(new Set([ASKED_FOR('https://target.eth')]))
    expect([...keys][0]).toHaveLength(43)
    expect(JSON.stringify(asked)).not.toContain('target.eth')
  })

  it('sends another partition\'s reads under another key, so the node keeps what each fetched apart', async () => {
    const { asked, host } = await started()
    await get(host.port, 'fixture.eth', '/', 'https://one.eth')
    await get(host.port, 'fixture.eth', '/', 'https://two.eth')
    const byKey = (key: string): number => asked.filter((request) => request.header === key).length
    expect(byKey(ASKED_FOR('https://one.eth'))).toBeGreaterThan(0)
    expect(byKey(ASKED_FOR('https://two.eth'))).toBeGreaterThan(0)
    expect(ASKED_FOR('https://one.eth')).not.toBe(ASKED_FOR('https://two.eth'))
  })

  it('keys a key by the salt: another profile\'s salt gives the same partition another key', () => {
    expect(partitionStoreKey('cd'.repeat(32), 'https://one.eth')).not.toBe(ASKED_FOR('https://one.eth'))
  })
})

describe('startProtocols', () => {
  it('runs exactly the protocols the shell routes and shows, in the same order, and one more that serves no namespace', () => {
    const descriptors = startProtocols(config(), deps()).protocols.map((p) => p.descriptor)
    expect(descriptors.filter((descriptor) => descriptor.rowsOnly !== true)).toEqual(BUILTIN_PROTOCOLS)
    expect(descriptors.filter((descriptor) => descriptor.rowsOnly === true)).toEqual([NAMES])
  })

  it('holds the rows every name loads from in that protocol, and none in the protocol of a namespace', () => {
    const { protocols } = startProtocols(config(), deps())
    expect(protocols.find((p) => p.descriptor.id === NAMES.id)?.sources.map((source) => source.row)).toEqual(expect.arrayContaining(['https', 'http']))
    expect(protocols.filter((p) => p.descriptor.rowsOnly !== true).flatMap((p) => p.sources.map((source) => source.row))).not.toEqual(expect.arrayContaining(['https']))
  })

  it('holds a row a protocol brought once, with the integration that declared it, and asks for what it reads when an address is opened, not when the protocols start', async () => {
    let asked = 0
    const reads = (): SchemeReads => { asked += 1; return NO_SCHEME_READS }
    const row = 'https://web3.example#fixture@web3'
    const source = { row, record: 'web3', scheme: 'web3', handle: 'p0123456789ab', name: 'Fixture' }
    const rows = startProtocols(config({ protocolRows: [source, source] }), deps(), undefined, undefined, undefined, reads).protocols.flatMap((protocol) => protocol.sources).filter((each) => each.row === row)
    expect(rows).toHaveLength(1)
    expect(asked).toBe(0)
    const record: NameRecord = { type: 'web3', key: 'contentcontract', pointer: { kind: 'web3', address: `0x${'ab'.repeat(20)}`, chain: 'eth' }, provenance: { via: 'fixture' } }
    await expect(rows[0]?.gatherer.mount('x.example', [record])).rejects.toMatchObject({ failure: 'unavailable', message: 'no integration is on for web3:// addresses' })
    expect(asked).toBe(1)
  })

  it('holds no row of a protocol until one is brought', () => {
    const rows = startProtocols(config(), deps()).protocols.flatMap((protocol) => protocol.sources.map((source) => source.row))
    expect(rows).not.toContain('web3')
    expect(rows.filter((row) => row.includes('#'))).toEqual([])
  })
})

describe('startHost', () => {
  it('serves an ipfs:// address from its canonical origin, with no light client, and calls it proven by the address', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    const cid = dag.root.toV1().toString()
    const redirect = await get(host.port, 'ipfs.orivon', `/${dag.root.toV0().toString()}/`)
    expect(redirect).toMatchObject({ status: 301, location: `https://${cid}.ipfs.orivon/` })
    expect(await get(host.port, `${cid}.ipfs.orivon`)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    const provenance = await host.answer({ kind: 'provenance', host: `${cid}.ipfs.orivon`, partition: `https://${cid}.ipfs.orivon` })
    expect(provenance).toMatchObject({ resolver: 'ipfs-address', pointers: [{ step: 'contenthash', provenance: { via: 'address' } }], ddoc: { status: 'met' } })
  })

  it('serves a fixture name from IPFS through the loopback server, and reports its provenance', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect(host.fingerprint).toMatch(/^sha256\//)
    expect(await get(host.port, 'fixture.eth')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    const provenance = await host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://fixture.eth' })
    expect(provenance).toMatchObject({ host: 'fixture.eth', resolver: 'fixture', root: { kind: 'ipfs', cid: dag.root.toString() }, ddoc: { status: 'met' } })
  })

  it('reports a .eth name mounted from IPFS as an ipfs name, and an ipfs:// address it serves as nothing', async () => {
    const d = deps()
    const host = await startHost(config(), d)
    running.push(host)
    const cid = dag.root.toV1().toString()
    expect((await get(host.port, `${cid}.ipfs.orivon`)).status).toBe(200)
    expect(d.posted.filter((message) => message.type === 'name-scheme')).toEqual([])
    expect((await get(host.port, 'fixture.eth')).status).toBe(200)
    expect(d.posted.filter((message) => message.type === 'name-scheme')).toEqual([{ type: 'name-scheme', host: 'fixture.eth', scheme: 'ipfs' }])
  })

  it('reports nothing for a name that does not resolve', async () => {
    const d = deps()
    const host = await startWithNothingFound({}, d)
    running.push(host)
    expect((await get(host.port, 'unknown.eth')).status).toBeGreaterThanOrEqual(400)
    expect(d.posted.filter((message) => message.type === 'name-scheme')).toEqual([])
  })

  it("keeps a name one site's pages opened out of every other site's partition", async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect((await get(host.port, 'fixture.eth', '/', 'https://news.example')).status).toBe(200)
    expect(await host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://news.example' })).not.toBeNull()
    expect(await host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://fixture.eth' })).toBeNull()
    expect(await host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://tracker.example' })).toBeNull()
  })

  it('serves a `.og` fixture name as it serves a `.eth` one, and reports its provenance', async () => {
    const host = await startHost(config({ namePaths: ETH_OG_PATHS, nameResolvers: [{ namespace: '.og', handle: 'og', name: 'Names', reaches: false }], fixtures: { 'fixture.og': `ipfs://${dag.root.toString()}` } }), deps())
    running.push(host)
    expect(await get(host.port, 'fixture.og')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    const provenance = await host.answer({ kind: 'provenance', host: 'fixture.og', partition: 'https://fixture.og' })
    expect(provenance).toMatchObject({ host: 'fixture.og', resolver: 'fixture', root: { kind: 'ipfs', cid: dag.root.toString() }, ddoc: { status: 'met' } })
  })

  it('refuses fixture names unless the build allows them: the name is asked of its row like any other and fails closed when that cannot answer', async () => {
    const d = deps({ fixturesAllowed: false })
    const host = await startWithRowFailing({ namePaths: ETH_OG_PATHS }, d)
    running.push(host)
    const reply = await get(host.port, 'fixture.eth')
    expect(reply.status).toBe(502)
    expect(reply.body).not.toContain('<h1>fixture</h1>')
    expect(d.posted.filter((message) => message.type === 'code-call' && message.args[0] === 'fixture.eth')).toHaveLength(1)
    // No installed name resolver holds `.og` in this run, so the name is nobody's to answer, as for any top-level domain no row holds.
    const og = await get(host.port, 'fixture.og')
    expect(og.status).toBe(404)
    expect(og.body).toContain('No name resolver is on for .og names')
  })

  it('fails every real name closed while its row cannot answer, and says on the page which row could not; the host runs no light client of its own to blame', async () => {
    const d = deps()
    const host = await startWithRowFailing({}, d)
    running.push(host)
    const reply = await get(host.port, 'vitalik.eth')
    expect(reply.status).toBe(502)
    expect(reply.body).toContain('Cannot check this site right now')
    expect(reply.body).toContain('your name resolver, ENS (installed resolver), could not answer')
    expect(reply.body).not.toContain('switched off')
    expect(await host.answer({ kind: 'status' })).toEqual({ state: 'off' })
  })

  it('has no provenance for a name it has not mounted', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect(await host.answer({ kind: 'provenance', host: 'other.eth', partition: 'https://other.eth' })).toBeNull()
  })

  it('rejects when the port is taken', async () => {
    const first = await startHost(config(), deps())
    running.push(first)
    await expect(startHost(config({ port: first.port }), deps())).rejects.toThrow(/EADDRINUSE/)
  })
})

describe('a name whose records are not found', () => {
  it('is forgotten: the host says it is no longer shown under a scheme, once, and has nothing to say of a name it never reported', async () => {
    const d = deps()
    const host = await startWithNothingFound({ nameSchemes: { 'was.eth': 'ipfs' } }, d)
    running.push(host)
    expect((await get(host.port, 'unknown.eth')).status).toBeGreaterThanOrEqual(400)
    expect(d.posted.filter((message) => message.type === 'name-scheme')).toEqual([])
    expect((await get(host.port, 'was.eth')).status).toBeGreaterThanOrEqual(400)
    expect(d.posted.filter((message) => message.type === 'name-scheme')).toEqual([{ type: 'name-scheme', host: 'was.eth', scheme: '' }])
    expect((await get(host.port, 'was.eth')).status).toBeGreaterThanOrEqual(400)
    expect(d.posted.filter((message) => message.type === 'name-scheme')).toHaveLength(1)
  })
})

describe('what a name with nothing to load says', () => {
  it('shows the website of a name that has only a url record, on the not-found page and never as unsupported', async () => {
    const host = await startHost(config({ fixtures: { 'link.eth': { url: 'https://bisq.network/' } } }), deps())
    running.push(host)
    const page = await get(host.port, 'link.eth', '/', undefined, DOCUMENT)
    expect(page.status).toBe(404)
    expect(page.body).toContain('Its owner lists a website: <a href="https://bisq.network/" rel="noreferrer">https://bisq.network/</a>')
    expect(page.body).not.toContain('not supported')
  })

  it('says an Arweave or torrent record is not loadable yet, in its own words', async () => {
    const arweave = `${'a'.repeat(43)}`
    const host = await startHost(config({ fixtures: { 'arw.eth': { 'content.arw': arweave } } }), deps())
    running.push(host)
    const page = await get(host.port, 'arw.eth', '/', undefined, DOCUMENT)
    expect(page.status).toBe(501)
    expect(page.body).toContain('This name points to Arweave content (content.arw), which this version of Orivon cannot load yet.')
  })
})

describe('a source set to Ask', () => {
  it('offers the Swarm node once, with its own button, and the press says yes to that row only', async () => {
    const { site, swarm } = await (async () => {
      const chunks = new Map<string, Uint8Array>()
      const built = buildSite({ 'index.html': '<h1>on swarm</h1>' }, chunks)
      return { site: built, swarm: fakeSwarm(chunks) }
    })()
    const order = setMode(DEFAULT_LOAD_ORDER, 'swarm-node', 'ask')
    const host = await startHost(config({ loadOrder: order, swarmEndpoints: ['https://swarm.endpoint'], swarmNode: true, fixtures: { 'swarm.eth': `bzz://${site}` } }), deps({ fetch: async (url, init) => await swarm.fetch(url, { headers: {}, signal: init?.signal ?? new AbortController().signal }) }))
    running.push(host)
    const asked = await get(host.port, 'swarm.eth', '/', undefined, DOCUMENT)
    expect(asked.status).toBe(502)
    expect(swarm.requests).toEqual([])
    expect(asked.body).toContain('id="load-through-swarm-node"')
    expect(asked.body).toContain('Load from Orivon&#39;s Swarm node once')
    const href = /id="load-through-swarm-node" href="([^"]+)"/.exec(asked.body)?.[1]?.replaceAll('&#38;', '&') ?? ''
    expect(href).toMatch(/^\/\.orivon\/load-through\?source=swarm-node&token=/)
    // The token is for this row: pressed as another row's source it is refused.
    expect((await get(host.port, 'swarm.eth', href.replace('source=swarm-node', 'source=ipfs-gateways'), undefined, { ...PRESS })).status).toBe(403)
  })
})
