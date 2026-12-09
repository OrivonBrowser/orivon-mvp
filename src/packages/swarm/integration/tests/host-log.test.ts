// What the Swarm node's page says of a read of `SWARM_0_1` in the log of the page: the browser writes a warning of a hosted page to the log a bug report carries, so a slow or partial read is not silent there.
// The page script is run as the browser runs it, over a surface the test gives it, with the node's start and the earlier node's carry left out. The lines are words and counts: no address and no site.
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { fakeSwarm } from '../../../../protocols/swarm/tests/swarm.test-helpers.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { OFFER_PATH } from '../../../../integrations/host-offer-wire.js'
import { SWARM_ENDPOINT } from '../declaration.js'
import { pageStorage } from '../../reader/tests/page-storage.test-helpers.js'

// The node is reached over a connection the browser lends the page, never by the page's `fetch`, which speaks only to the browser's own door at the page's origin, for its report: the test serves the connection's answers from the fake node.
const served = vi.hoisted(() => ({ serve: undefined as undefined | ((url: string, init: { readonly headers: Readonly<Record<string, string>>, readonly signal: AbortSignal }) => Promise<Response>), opened: 0 }))
vi.mock('../tcp-fetch.js', () => ({
  createTcpFetch: () => async (url: string, init: never) => {
    served.opened += 1
    return await served.serve!(url, init)
  }
}))
vi.mock('../lifecycle.js', () => ({ createNodeLifecycle: () => ({ ensure: async () => undefined, touch: () => {} }) }))
vi.mock('../node-page.js', () => ({ keptInStorage: () => false, startSwarmNode: async () => { throw new Error('the node is not run here') } }))
vi.mock('../../node/import-offered.js', () => ({
  KEY_SECRET_NAME: 'key-secret',
  WAITING_CONDITION: 'earlier-node',
  WAITING_CONDITION_WORDS: 'Waiting to carry the earlier node',
  beforeNodeStarts: async () => undefined,
  carryEarlierNode: () => ({})
}))

const BIG_FILE_BYTES = 300_000

type Get = (context: IntegrationCallContext, reference: unknown, path?: unknown) => Promise<Uint8Array>

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetModules()
})

describe('the Swarm node page reading for a site', () => {
  it('writes what a read of a large file came to to the page\'s log, in counts, naming no address', async () => {
    const chunks = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': '<h1>home</h1>', 'big.js': 'x'.repeat(BIG_FILE_BYTES) }, chunks)
    const provided = new Map<string, { get: Get }>()
    const refusal = (reason: string): Error => new Error(reason)
    const surface = { net: {}, secrets: {}, condition: () => {}, refusal, unavailable: refusal, use: async () => null, provide: (code: string, functions: { get: Get }) => { provided.set(code, functions) }, onForget: () => {} }
    vi.stubGlobal('window', { orivonIntegration: surface, localStorage: pageStorage() })
    served.serve = fakeSwarm(chunks).fetch
    const pageFetch = vi.fn(async (_input: unknown) => { throw new Error('the page\'s own fetch is kept from its node') })
    vi.stubGlobal('fetch', pageFetch)
    const lines: string[] = []
    vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { lines.push(String(line)) })

    await import('../host.js')
    const get = provided.get('SWARM_0_1')?.get
    expect(get).toBeDefined()
    const context = { signal: new AbortController().signal, partition: 'space-one', progress: () => {} } as unknown as IntegrationCallContext
    const bytes = await get!(context, root, 'big.js')

    expect(bytes).toHaveLength(BIG_FILE_BYTES)
    expect(served.opened).toBeGreaterThan(0)
    expect(pageFetch.mock.calls.map(([input]) => String(input)).filter((input) => !input.startsWith(OFFER_PATH))).toEqual([])
    expect(lines.filter((line) => line.startsWith('swarm: a site mounted in '))).toHaveLength(1)
    expect(lines.filter((line) => new RegExp(`^swarm: a file read, ${String(BIG_FILE_BYTES)} bytes in \\d+ ms`).test(line))).toHaveLength(1)
    expect(lines.filter((line) => line.includes(root) || line.includes('space-one') || line.includes(SWARM_ENDPOINT))).toEqual([])
    // The page script and everything it imports are loaded here, which takes longer than a unit's usual five seconds on a busy machine.
  }, 30_000)
})
