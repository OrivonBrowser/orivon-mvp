// A principal's code read of a scheme whose protocol brought rows takes the word of the row it reads through only while main says that word counts (`readerWordCounts`: the same rule and the same
// rating source `orivon.fetch` is held to). A row whose word does not count is passed over as an unchecked row is, the read answers `unverifiable` when none counts, and an ask main does
// not answer is a row that does not count. The reader here is the IPFS package's, over a fake network: `reader.calls` says which row each call was made for.

import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID, ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { FromHost, HostConfig, HostRequest } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const GATEWAY = 'https://a.gateway'
const NODE = 'http://127.0.0.1:20123'
const SALT = 'ab'.repeat(32)
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }
const PARTITION = 'code:https://app.example'
const dag = await buildDag({ 'index.html': '<h1>typed</h1>' })
const CID = dag.root.toString()
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: { nym: 0, socks5: 0, integration: 0 }, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...overrides }
}

/** Main's answer to "does this row's word count", by row id; every row counts unless `counts` says otherwise. `asked` lists the rows main was asked about, in order. A spec that passes no `counts` function gives the host no way to ask. */
async function started (order: readonly LoadRow[], counts: ((row: string) => boolean | Promise<boolean>) | undefined, reaches: boolean, now?: (row: string) => boolean | Promise<boolean>) {
  const gw = fakeGateways(dag.blocks)
  const reader = ipfsWorld({ fetch: gw.fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, order, reaches)
  const asked: string[] = []
  const askedNow: string[] = []
  const deps: HostDeps = {
    fetch: async () => { throw new Error('the host reads nothing itself in this test') },
    routedFetch: () => async () => { throw new Error('the host reads nothing itself in this test') },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: reader.post((_message: FromHost) => {}),
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    ...(counts === undefined ? {} : { readerCounts: async (row: string) => { asked.push(row); return await counts(row) } }),
    ...(now === undefined ? {} : { readerCountsNow: async (row: string) => { askedNow.push(row); return await now(row) } })
  }
  const host = await startHost(config({ ...reader.config, protocolPartitionSalt: SALT }), deps)
  reader.attach(host)
  running.push(host)
  return { host, reader, gw, asked, askedNow }
}

const REQUESTS: ReadonlyArray<readonly [string, HostRequest]> = [
  ['get', { kind: 'ipfs-get', cid: CID, path: 'index.html', partition: PARTITION, maxBytes: 1_000_000 }],
  ['list', { kind: 'ipfs-folder', cid: CID, partition: PARTITION }]
]
const toGateway = (gw: { readonly requests: readonly string[] }): string[] => gw.requests.filter((url) => url.startsWith(`${GATEWAY}/`))

describe('a principal\'s code read through a protocol\'s rows, and what main says of the reader behind the row', () => {
  for (const [name, request] of REQUESTS) {
    it(`${name}: passes over a row whose word does not count, answers unverifiable, and asks the reader nothing`, async () => {
      const { host, reader, gw, asked } = await started(ipfsOrder('on', 'off'), () => false, true)
      expect(await host.answer(request)).toMatchObject({ ok: false, failure: 'unverifiable' })
      expect(asked).toEqual([NODE_ROW_ID])
      expect(reader.calls).toEqual([])
      expect(gw.requests).toEqual([])
    })

    it(`${name}: reads through the row when main says its word counts, as it does for a reader nobody has rated`, async () => {
      const { host, reader, asked } = await started(ipfsOrder('on', 'off'), () => true, true)
      expect(await host.answer(request)).toMatchObject({ ok: true })
      expect(asked[0]).toBe(NODE_ROW_ID)
      expect(reader.calls.length).toBeGreaterThan(0)
    })

    it(`${name}: counts a missing answer from main as a word that does not count`, async () => {
      const { host, reader, gw } = await started(ipfsOrder('on', 'off'), undefined, true)
      expect(await host.answer(request)).toMatchObject({ ok: false, failure: 'unverifiable' })
      expect(reader.calls).toEqual([])
      expect(gw.requests).toEqual([])
    })

    it(`${name}: counts a failed ask as a word that does not count`, async () => {
      const { host, reader } = await started(ipfsOrder('on', 'off'), () => { throw new Error('main did not answer') }, true)
      expect(await host.answer(request)).toMatchObject({ ok: false, failure: 'unverifiable' })
      expect(reader.calls).toEqual([])
    })
  }

  it('goes on to the next row the person has On when the first row\'s word does not count, and reads only through the one that does', async () => {
    const { host, reader, asked } = await started(ipfsOrder('on', 'on'), (row) => row !== NODE_ROW_ID, false)
    expect(await host.answer(REQUESTS[0]![1])).toMatchObject({ ok: true })
    // The row that counts is asked once more as the read opens a file of its mount (`askedOnEveryRead`).
    expect(asked).toEqual([NODE_ROW_ID, GATEWAYS_ROW_ID, GATEWAYS_ROW_ID])
    expect(reader.calls.filter((call) => call.endsWith(':mount')).map((call) => call.split(':')[0])).toEqual(['gateways'])
  })

  it('asks main about no row after one counts, so the rows placed after it are not asked about', async () => {
    const { host, asked } = await started(ipfsOrder('on', 'on'), () => true, false)
    expect(await host.answer(REQUESTS[0]![1])).toMatchObject({ ok: true })
    // Once as the row is chosen and once as the read opens a file of its mount (`askedOnEveryRead`); never the row placed after it.
    expect(asked).toEqual([NODE_ROW_ID, NODE_ROW_ID])
  })

  it('answers unverifiable, and reads nothing, when no row the person has On counts', async () => {
    const { host, reader, gw, asked } = await started(ipfsOrder('on', 'on'), () => false, false)
    expect(await host.answer(REQUESTS[0]![1])).toMatchObject({ ok: false, failure: 'unverifiable' })
    expect(asked).toEqual([NODE_ROW_ID, GATEWAYS_ROW_ID])
    expect(reader.calls).toEqual([])
    expect(toGateway(gw)).toEqual([])
  })

  it('asks main afresh for each read, never the answer the host kept for a page\'s files, so a reader rated Level 1 a moment ago serves no code', async () => {
    const { host, reader, gw, asked, askedNow } = await started(ipfsOrder('on', 'off'), () => true, true, () => false)
    expect(await host.answer(REQUESTS[0]![1])).toMatchObject({ ok: false, failure: 'unverifiable' })
    expect(askedNow).toEqual([NODE_ROW_ID])
    expect(asked).toEqual([])
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
  })

  for (const [name, request] of REQUESTS) {
    it(`${name}: asks main again at the next read of the same content, so a reader rated Level 1 since serves no code from the mount the host kept`, async () => {
      let rated = true
      const { host, reader, asked } = await started(ipfsOrder('on', 'off'), () => rated, true)
      expect(await host.answer(request)).toMatchObject({ ok: true })
      const mounts = reader.calls.filter((call) => call.endsWith(':mount')).length
      rated = false
      expect(await host.answer(request)).toMatchObject({ ok: false, failure: 'unverifiable' })
      expect(reader.calls.filter((call) => call.endsWith(':mount')).length).toBe(mounts)
      expect(asked.at(-1)).toBe(NODE_ROW_ID)
      rated = true
      expect(await host.answer(request)).toMatchObject({ ok: true })
    })
  }

  it('asks main about no row the person has Off, and answers unavailable when none is On', async () => {
    const { host, asked } = await started(ipfsOrder('off', 'off'), () => true, false)
    expect(await host.answer(REQUESTS[0]![1])).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(asked).toEqual([])
  })
})
