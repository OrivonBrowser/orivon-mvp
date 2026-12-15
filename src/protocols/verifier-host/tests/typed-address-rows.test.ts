// A website's typed address of a scheme whose protocol brought rows (`<cid>.ipfs.orivon`) is loaded through the person's rows as a name's record is: the reader is asked once per row
// the person has On, in their order, each as that row; a row on Ask is read only after the person's yes; a tunnel's rule is applied row by row; with no row On nothing is read.
// The reader here is the IPFS package's, over a fake network: `reader.calls` says which row each call was made for, `gw.requests` which server was asked.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { LOADED_UNDER_HEADER, LOAD_FROM_HEADER } from '../../../loader/fetch/content-root.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID, ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { moveRow } from '../../resolution/load-order.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { NODE_NOT_TUNNELLED } from '../integration-source.js'
import { ipfsContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const NODE = 'http://127.0.0.1:20123'
const SALT = 'ab'.repeat(32)
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }
const DOCUMENT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const PRESS = { 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1' }
const dag = await buildDag({ 'index.html': '<h1>typed</h1>' })
const TYPED = `${dag.root.toString()}.ipfs.orivon`
/** An IPNS key as an address names it: the scheme is the integration's second, whose claim has a handle of its own. */
const KEY = 'k51qzi5uqu5dhhewuej9j91t82l1czvjpyka2sg2amb9avxvyatzk548lxx2ur'
const TYPED_KEY = `${KEY}.ipns.orivon`
const SERVED = { status: 200, body: '<h1>typed</h1>' }
const onPage = (words: string): string => words.replaceAll('"', '&#34;')
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: { nym: 0, socks5: 0, integration: 0 }, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, ...overrides }
}

/** The package's reader in a host with the person's `order`: both rows answer from one fake network, `gw.requests` lists every server it was asked. `reaches`: the node's row reaches a node, as main marks it. */
async function started (order: readonly LoadRow[], overrides: Partial<HostConfig> = {}, reaches = true, counts: ((row: string) => boolean | Promise<boolean>) | null = () => true, posted: FromHost[] = []) {
  const gw = fakeGateways(dag.blocks)
  const reader = ipfsWorld({ fetch: gw.fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, order, reaches)
  const deps: HostDeps = {
    fetch: async () => { throw new Error('the host reads nothing itself in this test') },
    routedFetch: () => async () => { throw new Error('the host reads nothing itself in this test') },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: reader.post((message: FromHost) => { posted.push(message) }),
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    ...(counts === null ? {} : { readerCounts: async (row: string) => await counts(row) })
  }
  const host = await startHost(config({ ...reader.config, protocolPartitionSalt: SALT, tunnelSitesReadIntegrations: { nym: true, socks5: true, integration: true }, ...overrides }), deps)
  reader.attach(host)
  running.push(host)
  return { host, reader, gw }
}

async function get (host: RunningHost, tunnel: TunnelRoute | undefined, headers: Record<string, string> = DOCUMENT, path = '/', typed = TYPED): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: tunnel === undefined ? host.port : host.routePorts[tunnel], path, servername: typed, rejectUnauthorized: false, headers: { host: typed, 'x-orivon-partition': `https://${typed}`, ...headers } }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => { body += chunk.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    }).on('error', reject).end()
  })
}

/** The word the answer to a typed page's document says its load was: `checked` only for bytes checked against hashes the address gave. */
async function loadedUnder (host: RunningHost, headers: Record<string, string> = DOCUMENT): Promise<string | undefined> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: host.port, path: '/', servername: TYPED, rejectUnauthorized: false, headers: { host: TYPED, 'x-orivon-partition': `https://${TYPED}`, ...headers } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.headers[LOADED_UNDER_HEADER] as string | undefined) })
    }).on('error', reject).end()
  })
}

/** The address of the button the error page offers for a row set to Ask, and the row it offers. */
const offerOf = (body: string): string => /class="retry" id="load-through-[^"]*" href="([^"]+)"/.exec(body)?.[1]?.replaceAll('&#38;', '&') ?? ''
const rowOffered = (body: string): string => decodeURIComponent(/source=([^&]+)/.exec(offerOf(body))?.[1] ?? '')
const asked = (reader: { readonly calls: readonly string[] }): Set<string> => new Set(reader.calls.map((call) => call.split(':')[0] as string))
const toGateway = (gw: { readonly requests: readonly string[] }): string[] => gw.requests.filter((url) => url.startsWith(`${GATEWAY}/`))
const toNode = (gw: { readonly requests: readonly string[] }): string[] => gw.requests.filter((url) => url.startsWith(`${NODE}/`))

describe('a website\'s typed address, with the person\'s rows', () => {
  it('reads the gateways and never asks the node when the node\'s row is Off and the gateways are On', async () => {
    const { host, reader, gw } = await started(ipfsOrder('off', 'on'))
    expect(await get(host, undefined)).toEqual(SERVED)
    expect(asked(reader)).toEqual(new Set(['gateways']))
    expect(toGateway(gw).length).toBeGreaterThan(0)
    expect(toNode(gw)).toEqual([])
  })

  it('asks the row for an address of the integration\'s second scheme, as it does for its first: an IPNS key is read for a row and never for none', async () => {
    const { host, reader, gw } = await started(ipfsOrder('off', 'on'))
    const answer = await get(host, undefined, DOCUMENT, '/', TYPED_KEY)
    expect(answer.body).not.toContain('names none')
    expect(reader.calls.filter((call) => call.endsWith(':mount'))).toEqual(['gateways:mount'])
    expect(asked(reader)).toEqual(new Set(['gateways']))
    expect(toNode(gw)).toEqual([])
    expect(toGateway(gw).some((url) => url.includes(`/ipns/${KEY}`))).toBe(true)
  })

  it('reads the node and no gateway when the node\'s row is On and the gateways are on Ask', async () => {
    const { host, reader, gw } = await started(ipfsOrder('on', 'ask'))
    expect(await get(host, undefined)).toEqual(SERVED)
    expect(asked(reader)).toEqual(new Set(['node']))
    expect(toNode(gw).length).toBeGreaterThan(0)
    expect(toGateway(gw)).toEqual([])
  })

  it('reads nothing, and says why, when both rows are Off', async () => {
    const { host, reader, gw } = await started(ipfsOrder('off', 'off'))
    const answer = await get(host, undefined)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain('no source you have turned on loads')
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
  })

  it('offers the gateways, and reads none before the yes, when the node cannot serve and the gateways are on Ask', async () => {
    const { host, reader, gw } = await started(ipfsOrder('on', 'ask'))
    gw.missing.add(NODE)
    const refused = await get(host, undefined)
    expect(refused.status).toBe(502)
    expect(rowOffered(refused.body)).toBe(GATEWAYS_ROW_ID)
    expect(reader.calls).toContain('node:mount')
    expect(asked(reader)).toEqual(new Set(['node']))
    expect(toGateway(gw)).toEqual([])
    expect(await get(host, undefined, PRESS, offerOf(refused.body))).toMatchObject({ status: 303 })
    expect(toGateway(gw)).toEqual([])
    expect(await get(host, undefined)).toEqual(SERVED)
    expect(reader.calls).toContain('gateways:mount')
    expect(toGateway(gw).length).toBeGreaterThan(0)
  })

  it('goes on to the next row On when the first cannot serve', async () => {
    const { host, reader, gw } = await started(ipfsOrder('on', 'on'))
    gw.missing.add(NODE)
    expect(await get(host, undefined)).toEqual(SERVED)
    expect(reader.calls.filter((call) => call.endsWith(':mount')).map((call) => call.split(':')[0])).toEqual(['node', 'gateways'])
  })

  it('reads in the person\'s order: the gateways placed before the node are read first, and the node is not asked when they serve', async () => {
    const { host, reader, gw } = await started(moveRow(ipfsOrder('on', 'on'), GATEWAYS_ROW_ID, 0))
    expect(await get(host, undefined)).toEqual(SERVED)
    expect(asked(reader)).toEqual(new Set(['gateways']))
    expect(toNode(gw)).toEqual([])
  })

  it('reads a row\'s own content only: the call that serves a row is the one that reads for it, and the reads of its mount are asked as the same row', async () => {
    const { host, reader } = await started(ipfsOrder('off', 'on'))
    expect(await get(host, undefined)).toEqual(SERVED)
    expect(reader.calls).toContain('gateways:canonical')
    expect(reader.calls).toContain('gateways:read')
    expect(reader.calls.some((call) => call.startsWith('typed:'))).toBe(false)
  })
})

describe('what a typed address read through the person\'s rows says of its bytes', () => {
  it('is checked when the reader, which hashes every block against the address, served it', async () => {
    const { host } = await started(ipfsOrder('off', 'on'))
    expect(await loadedUnder(host)).toBe('checked')
  })

  it('is checked through a reader nobody has rated, which main says counts, and names that reader', async () => {
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, (row) => row === GATEWAYS_ROW_ID)
    expect(await loadedUnder(host)).toBe('checked')
  })

  it('is not checked through a reader rated Level 1, which main says does not count, and names no reader', async () => {
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, () => false)
    expect(await loadedUnder(host)).toBe('unchecked-https')
  })

  it('is not checked when main gives no answer about the reader', async () => {
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, null)
    expect(await loadedUnder(host)).toBe('unchecked-https')
  })
})

describe('the hold on a typed address\'s page, for a site that holds a broad grant nobody confirmed', () => {
  const HELD_DOCUMENT = { ...DOCUMENT, 'x-orivon-hold-unchecked': 'https' }
  const heldNotices = (posted: readonly FromHost[]): FromHost[] => posted.filter((message) => message.type === 'source-held')

  it('is lifted by the reader that checked the page against its address, while main says its word counts', async () => {
    const posted: FromHost[] = []
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, () => true, posted)
    const answer = await get(host, undefined, HELD_DOCUMENT)
    expect(answer).toMatchObject({ status: 200, body: SERVED.body })
    expect(heldNotices(posted)).toEqual([])
    expect(await loadedUnder(host, HELD_DOCUMENT)).toBe('checked')
  })

  it('is not lifted by a reader rated Level 1, whose word main says does not count: the shell is told, and no page is sent', async () => {
    const posted: FromHost[] = []
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, () => false, posted)
    const answer = await get(host, undefined, HELD_DOCUMENT)
    expect(answer.status).toBe(503)
    expect(answer.body).not.toContain(SERVED.body)
    expect(heldNotices(posted)).toMatchObject([{ type: 'source-held', host: TYPED, navigation: true }])
  })

  it('holds the next document when the rating of the reader that lifted it falls, whatever the mount kept, and lifts again when it rises', async () => {
    const posted: FromHost[] = []
    let rated = true
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, () => rated, posted)
    expect(await get(host, undefined, HELD_DOCUMENT)).toMatchObject(SERVED)
    // The mount that lifted the hold is still fresh: nothing is mounted again, the document asks main afresh.
    rated = false
    const held = await get(host, undefined, HELD_DOCUMENT)
    expect(held.status).toBe(503)
    expect(held.body).not.toContain(SERVED.body)
    expect(heldNotices(posted)).toMatchObject([{ type: 'source-held', host: TYPED, navigation: true }])
    rated = true
    expect(await get(host, undefined, HELD_DOCUMENT)).toMatchObject(SERVED)
  })

  it('holds a document and no file of the page whose reader\'s rating fell: a file takes the answer main gave a few seconds ago and says it was not checked', async () => {
    const posted: FromHost[] = []
    let rated = true
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, () => rated, posted)
    expect((await get(host, undefined, HELD_DOCUMENT)).status).toBe(200)
    rated = false
    const file = { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image', 'sec-fetch-site': 'same-origin', 'x-orivon-hold-unchecked': 'https' }
    expect(await get(host, undefined, file, '/index.html')).toMatchObject({ status: 200, body: SERVED.body })
    expect(await loadedUnder(host, file)).toBe('unchecked-https')
    expect(heldNotices(posted)).toEqual([])
    expect((await get(host, undefined, HELD_DOCUMENT)).status).toBe(503)
    expect(heldNotices(posted)).toHaveLength(1)
  })

  it('is not lifted when main gives no answer about the reader', async () => {
    const posted: FromHost[] = []
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, null, posted)
    expect((await get(host, undefined, HELD_DOCUMENT)).status).toBe(503)
    expect(heldNotices(posted)).toHaveLength(1)
  })

  it('asks the one question the document\'s word is asked with: the rating that records a load as unchecked holds the page', async () => {
    const asked: string[] = []
    const { host } = await started(ipfsOrder('off', 'on'), {}, true, (row) => { asked.push(row); return false })
    // With no hold on, the document is told it was not checked, by one question about the row that checked it.
    expect(await loadedUnder(host)).toBe('unchecked-https')
    expect(asked).toEqual([GATEWAYS_ROW_ID])
    // With the hold on, a question about the same row, answered the same way, holds the page.
    expect((await get(host, undefined, HELD_DOCUMENT)).status).toBe(503)
    expect(asked).toEqual([GATEWAYS_ROW_ID, GATEWAYS_ROW_ID])
  })
})

describe('the first hop of a typed address a row checked, which an install keeps a content id by', () => {
  const mountOf = async (host: RunningHost) => await host.answer({ kind: 'mount', host: TYPED, partition: `https://${TYPED}` }) as unknown as { pointers: readonly Record<string, unknown>[], servedFrom?: Record<string, unknown>, root?: unknown }

  it('is the address itself, as a content record of the claim\'s type, when the reader checked the page against the id the address names', async () => {
    const { host } = await started(ipfsOrder('off', 'on'))
    const mounted = await mountOf(host)
    const cid = dag.root.toString()
    expect(mounted.root).toEqual({ identity: `cid:${cid}` })
    expect(mounted.pointers).toEqual([{ step: 'contenthash', name: cid, pointer: ipfsContent(cid), provenance: { via: 'address' } }])
    expect(mounted.servedFrom).toMatchObject({ checks: 'verified', record: 'ipfs', checkedBy: { id: GATEWAYS_ROW_ID } })
  })
})

describe('a site\'s own choice of a row, for a typed address', () => {
  it('reads a row it picks that the person has On first, as it does for a name', async () => {
    const { host, reader } = await started(ipfsOrder('on', 'on'))
    await loadedUnder(host, { ...DOCUMENT, [LOAD_FROM_HEADER]: GATEWAYS_ROW_ID })
    expect(reader.calls.filter((call) => call.endsWith(':mount')).map((call) => call.split(':')[0])).toEqual(['gateways'])
  })

  it('never reads a row the person switched Off, whatever the site once picked', async () => {
    const { host, reader, gw } = await started(ipfsOrder('off', 'on'))
    expect(await get(host, undefined, { ...DOCUMENT, [LOAD_FROM_HEADER]: NODE_ROW_ID })).toEqual(SERVED)
    expect(asked(reader)).toEqual(new Set(['gateways']))
    expect(toNode(gw)).toEqual([])
  })

  it('reads nothing when the only row it picks is Off and none is On', async () => {
    const { host, reader, gw } = await started(ipfsOrder('off', 'off'))
    const answer = await get(host, undefined, { ...DOCUMENT, [LOAD_FROM_HEADER]: NODE_ROW_ID })
    expect(answer.status).toBe(502)
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
  })
})

describe('a tunnel\'s website and its typed address', () => {
  it('reads the gateways and never asks the node while the nodes do not follow its tunnel, when the gateways are On', async () => {
    const { host, reader, gw } = await started(ipfsOrder('on', 'on'), { tunnelSitesReadNodes: {} })
    expect(await get(host, 'nym')).toEqual(SERVED)
    expect(asked(reader)).toEqual(new Set(['gateways']))
    expect(reader.routes.every((call) => call.endsWith('@nym'))).toBe(true)
    expect(toNode(gw)).toEqual([])
  })

  it('offers the gateways, asking neither server, while the nodes do not follow its tunnel and the gateways are on Ask', async () => {
    const { host, reader, gw } = await started(ipfsOrder('on', 'ask'), { tunnelSitesReadNodes: {} })
    const refused = await get(host, 'nym')
    expect(refused.status).toBe(502)
    expect(refused.body).toContain(onPage(NODE_NOT_TUNNELLED))
    expect(rowOffered(refused.body)).toBe(GATEWAYS_ROW_ID)
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
  })

  it('reads the node once the nodes follow its tunnel', async () => {
    const { host, reader, gw } = await started(ipfsOrder('on', 'on'), { tunnelSitesReadNodes: { nym: true } })
    expect(await get(host, 'nym')).toEqual(SERVED)
    expect(asked(reader)).toEqual(new Set(['node']))
    expect(toGateway(gw)).toEqual([])
  })
})

describe('a typed address of a scheme held for one site\'s pages', () => {
  it('is read through no row from another place', async () => {
    const claims = ipfsWorld({ fetch: fakeGateways(dag.blocks).fetch }, ipfsOrder('on', 'on')).config.protocolSchemes
    const held = (claims ?? []).map((claim) => ({ ...claim, onlyFrom: 'https://only.example' }))
    const { host, reader, gw } = await started(ipfsOrder('on', 'on'), { protocolSchemes: held })
    const answer = await get(host, undefined)
    expect(answer.status).toBe(403)
    expect(answer.body).toContain('opens only from https://only.example')
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
  })
})
