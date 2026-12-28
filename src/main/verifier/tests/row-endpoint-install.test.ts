// The wiring of a row's server to this process (`row-endpoint-install.ts`), run through the chain a call takes: the registry's rows, `protocolRowOf`, the fence and the route's own requests.
// Electron's `net`, the route's own requests, the resolver and the proxy question are stood in for; the registry, the meter, `integrationRuns` and the fence are the real ones. A read of a
// server another integration brought is made as that integration's: on the call's route, counted to it and to nobody else, and stopped when it is off; the reader's own principal is
// never the sender and never the meter's key.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { createControlLimiter } from '../../../broker/transport/control-limiter.js'
import { installRowEndpoints } from '../row-endpoint-install.js'
import { protocolRowOf, rowSourcesOf } from '../scheme-claims.js'

const proxy = vi.hoisted(() => ({ applies: true, asked: [] as string[], changed: [] as Array<() => void>, dialled: [] as string[] }))
const seen = vi.hoisted(() => ({ netUrls: [] as string[], routes: [] as unknown[], metered: [] as unknown[], limitAfter: Number.POSITIVE_INFINITY, consumed: 0 }))

vi.mock('electron', () => ({
  net: { fetch: async (url: string) => { seen.netUrls.push(String(url)); return String(url).endsWith('/moved') ? new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/x' } }) : new Response('block') } }
}))
vi.mock('../../route/own-requests.js', () => ({
  // The sender is the route's own requests, whose `choice` is the tunnel the call is on: it signs in to that tunnel's front and never falls back to another way.
  ownFetchForTab: (ordinary: (url: string, init?: RequestInit) => Promise<Response>, choice: unknown) => async (url: string, init?: RequestInit) => { seen.routes.push(choice); return await ordinary(url, init) },
  ownRequestsTunnelled: () => false,
  fetchSigningInToNames: (ordinary: (url: string, init?: RequestInit) => Promise<Response>) => ordinary
}))
vi.mock('../../../loader/electron/resolve.js', () => ({ electronResolveSite: async () => ['93.184.216.34'] }))
vi.mock('../host-proxy.js', () => ({ ccipDirectFor: async (_seam: boolean, url: string) => { proxy.asked.push(url); return !proxy.applies } }))
vi.mock('../../route/system-proxy.js', () => ({ onSystemProxyAppliesChanged: (listener: () => void) => { proxy.changed.push(listener); return () => {} } }))
vi.mock('../../../protocols/verifier-host/direct-fetch.js', () => ({ createDirectFetch: () => async (url: string) => { proxy.dialled.push(url); return new Response('block') } }))
vi.mock('../../../broker/transport/control-limiter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/transport/control-limiter.js')>()
  return {
    ...actual,
    // The real bucket, with each key it is asked about written down, and a bucket that runs out after `limitAfter` requests.
    createControlLimiter: (now: () => number) => {
      const real = actual.createControlLimiter(now)
      return { ...real, tryConsume: (key: string, cost?: number) => { seen.metered.push(key); seen.consumed += 1; return seen.consumed <= seen.limitAfter && real.tryConsume(key, cost) } }
    }
  }
})

const ROW = { record: 'ipfs', id: 'main', mode: 'on', source: 'Mynet', note: 'verified' } as const
const reader = (): Integration => ({ type: 'protocol', id: 'reader', name: 'Reader', schemes: ['ipfs'], loadRows: [ROW], readsEndpoints: ['ipfs'], capabilities: { net: { tcp: { connect: ['localhost:24451'] } } } }) as unknown as Integration
const server = (): Integration => ({ type: 'data-gathering', id: 'gw', name: 'Gateway Co', records: ['ipfs'], endpoint: 'https://gateway.example' }) as unknown as Integration

function registry (): readonly IntegrationEntry[] {
  const declaration = reader()
  const inputs: NewInstalled[] = [
    installed(declaration, 'ipfs'),
    ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } })),
    installed(server(), 'ipfs')
  ]
  return inputs.reduce((all, input) => accepted(add(all, input)), seeded())
}

const principalOf = (entries: readonly IntegrationEntry[], id: string): string => entries.find((entry) => entry.declaration?.id === id)?.principal ?? ''

/** A call of the reader that serves the row the server's integration brought, on `route`, with the registry's rows as `entries()` reads them at each request. */
function callOn (entries: () => readonly IntegrationEntry[], route?: 'nym' | 'socks5' | 'integration') {
  const source = { entries, revocationOf: () => undefined, onChange: () => () => {} }
  const handle = rowSourcesOf(source).find((row) => row.name === 'Gateway Co')?.handle ?? ''
  const endpointOf = installRowEndpoints(entries)({ ...(route === undefined ? {} : { route }), signal: new AbortController().signal })
  return protocolRowOf([source], handle, 'ipfs', endpointOf)?.endpoint
}

beforeEach(() => {
  seen.netUrls = []
  seen.routes = []
  seen.metered = []
  seen.limitAfter = Number.POSITIVE_INFINITY
  seen.consumed = 0
  proxy.applies = true
  proxy.asked = []
  proxy.changed = []
  proxy.dialled = []
})

afterEach(() => { vi.useRealTimers() })

describe("a reader's read of the server another integration brought, as the browser wires it", () => {
  it("is sent on the call's route as the server's own request and counted to the server's integration alone, never the reader", async () => {
    const entries = registry()
    const serverPrincipal = principalOf(entries, 'gw')
    const readerPrincipal = principalOf(entries, 'reader')
    expect(serverPrincipal).not.toBe('')
    expect(readerPrincipal).not.toBe('')
    expect(readerPrincipal).not.toBe(serverPrincipal)
    await callOn(() => entries, 'socks5')?.fetch('/ipfs/bafy')
    await callOn(() => entries)?.fetch('/ipfs/bafz')
    expect(seen.netUrls).toEqual(['https://gateway.example/ipfs/bafy', 'https://gateway.example/ipfs/bafz'])
    expect(seen.routes).toEqual(['socks5', undefined])
    expect(seen.metered).toEqual([serverPrincipal, serverPrincipal])
    expect(seen.metered).not.toContain(readerPrincipal)
  })

  it("is the server's allowance that runs out, with nothing sent after it, and the reader's own is not drawn on", async () => {
    const entries = registry()
    const endpoint = callOn(() => entries)
    seen.limitAfter = 1
    await endpoint?.fetch('/a')
    await expect(endpoint?.fetch('/b')).rejects.toMatchObject({ code: 'limit' })
    expect(seen.netUrls).toEqual(['https://gateway.example/a'])
    expect(seen.metered).toEqual([principalOf(entries, 'gw'), principalOf(entries, 'gw')])
  })

  it("follows the server's integration: off, it answers unavailable and sends and counts nothing, whatever the reader is; the reader off changes nothing for the server's own rows", async () => {
    const entries = registry()
    let current = entries
    const endpoint = callOn(() => current)
    await endpoint?.fetch('/a')
    current = entries.map((entry) => entry.declaration?.id === 'gw' ? { ...entry, state: 'off' as const } : entry)
    await expect(endpoint?.fetch('/b')).rejects.toMatchObject({ code: 'unavailable' })
    expect(seen.netUrls).toEqual(['https://gateway.example/a'])
    expect(seen.metered).toHaveLength(1)
    current = entries.filter((entry) => entry.declaration?.id !== 'gw')
    await expect(endpoint?.fetch('/c')).rejects.toMatchObject({ code: 'unavailable' })
    expect(seen.netUrls).toHaveLength(1)
    current = entries.map((entry) => entry.declaration?.id === 'reader' ? { ...entry, state: 'off' as const } : entry)
    await endpoint?.fetch('/d')
    expect(seen.netUrls).toEqual(['https://gateway.example/a', 'https://gateway.example/d'])
  })

  it('reaches the server alone: no path names another origin, and the answer of a redirect is not followed', async () => {
    const entries = registry()
    const endpoint = callOn(() => entries, 'nym')
    for (const path of ['https://elsewhere.example/x', 'elsewhere.example/x', '/a#b', '/a b']) await expect(endpoint?.fetch(path)).rejects.toBeDefined()
    expect(seen.netUrls).toEqual([])
    expect(seen.metered).toEqual([])
    await expect(endpoint?.fetch('/moved')).rejects.toBeDefined()
    expect(seen.netUrls).toEqual(['https://gateway.example/moved'])
  })
})

describe("the bucket a server's reads are counted in, beside the control calls of the integration's own host", () => {
  /** Takes every token of a host's bucket, the way the integration's own calls would. */
  const drain = (limiter: ReturnType<typeof createControlLimiter>, key: string): number => {
    let taken = 0
    while (limiter.tryConsume(key) && taken < 10_000) taken += 1
    return taken
  }

  it("is its own: a host that drained its control calls leaves the reads admitted, and reads that drained it leave the host's calls admitted", async () => {
    // The clock is held, so nothing refills while the buckets are drained.
    vi.useFakeTimers({ toFake: ['Date'] })
    const entries = registry()
    const serverPrincipal = principalOf(entries, 'gw')
    const endpoint = callOn(() => entries)

    const busyHost = createControlLimiter(() => Date.now())
    expect(drain(busyHost, serverPrincipal)).toBeGreaterThan(0)
    expect(busyHost.tryConsume(serverPrincipal)).toBe(false)
    await expect(endpoint?.fetch('/first')).resolves.toBeDefined()

    const host = createControlLimiter(() => Date.now())
    for (let call = 0; call < 100; call += 1) expect(host.tryConsume(serverPrincipal)).toBe(true)
    let reads = 1
    for (; reads < 10_000; reads += 1) {
      const admitted = await endpoint?.fetch(`/read${String(reads)}`).then(() => true, (error: { code?: string }) => { if (error.code !== 'limit') throw error; return false })
      if (admitted !== true) break
    }
    expect(reads).toBeLessThan(10_000)
    await expect(endpoint?.fetch('/after')).rejects.toMatchObject({ code: 'limit' })
    expect(drain(host, serverPrincipal)).toBe(100)
  })
})

describe("whether a proxy applies to a row's server", () => {
  it("is asked about the server's own origin, and only a no from it lets the server be dialled directly", async () => {
    const entries = registry()
    await callOn(() => entries)?.fetch('/a')
    expect(proxy.asked).toEqual(['https://gateway.example/'])
    expect(proxy.dialled).toEqual([])
    expect(seen.netUrls).toEqual(['https://gateway.example/a'])
  })

  it('is asked again as soon as the system says its proxy changed', async () => {
    proxy.applies = false
    const entries = registry()
    const endpoint = callOn(() => entries)
    await endpoint?.fetch('/a')
    proxy.applies = true
    for (const changed of proxy.changed) changed()
    await endpoint?.fetch('/b')
    expect(proxy.dialled).toEqual(['https://gateway.example/a'])
    expect(seen.netUrls).toEqual(['https://gateway.example/b'])
  })
})
