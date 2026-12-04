import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'
import { FIXTURE_NODE_ID, createFixtureNodeProvider } from '../fixture-node.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'

const CODE = 'ETH_NET_0_1'
const OTHER = 'GNOSIS_NET_0_1'
const ENDPOINT = 'http://127.0.0.1:18545'
const ADDRESS = `0x${'aa'.repeat(20)}`

/** A JSON-RPC server on loopback that answers each method with the result given, and counts what it was asked. */
function serve (results: Readonly<Record<string, unknown>>): { readonly asked: string[] } {
  const asked: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const { method } = JSON.parse(init.body as string) as { method: string }
    asked.push(method)
    return Response.json({ jsonrpc: '2.0', id: 1, result: results[method] })
  }))
  return { asked }
}

function environment (service?: ReturnType<typeof createStandardsService>): BuiltinEnvironment {
  return { now: Date.now, partiesOf: (context) => service?.router.partiesOf(context) ?? { caller: 'internal:browser', internal: true }, routedApp: () => false }
}

function contextOf (prove: (block?: number) => void = () => {}): ProviderContext {
  return { depth: 0, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, prove }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('the stand-in for a node a suite serves', () => {
  it('answers a code it lists from the endpoint of that code, as the module declares the answer', async () => {
    const { asked } = serve({ eth_chainId: '0x1', eth_blockNumber: '0x10' })
    const provider = createFixtureNodeProvider({ [CODE]: { endpoint: ENDPOINT } }, environment())
    await expect(provider.call(CODE, 'chainId', [], contextOf())).resolves.toBe(1)
    await expect(provider.call(CODE, 'blockNumber', [], contextOf())).resolves.toBe(16)
    expect(asked).toEqual(['eth_chainId', 'eth_blockNumber'])
  })

  it('lists the codes of the suite and no other, and answers a code it does not list `unavailable` without asking the endpoint', async () => {
    const { asked } = serve({ eth_chainId: '0x1' })
    const provider = createFixtureNodeProvider({ [CODE]: { endpoint: ENDPOINT } }, environment())
    expect(provider.id).toBe(FIXTURE_NODE_ID)
    expect(provider.codes).toEqual([CODE])
    await expect(provider.call(OTHER, 'chainId', [], contextOf())).rejects.toMatchObject({ code: 'unavailable' })
    expect(asked).toEqual([])
  })

  it('answers each listed code from its own endpoint', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(url); return Response.json({ jsonrpc: '2.0', id: 1, result: url.endsWith(':2') ? '0x64' : '0x1' }) }))
    const provider = createFixtureNodeProvider({ [CODE]: { endpoint: 'http://127.0.0.1:1' }, [OTHER]: { endpoint: 'http://127.0.0.1:2' } }, environment())
    await expect(provider.call(CODE, 'chainId', [], contextOf())).resolves.toBe(1)
    await expect(provider.call(OTHER, 'chainId', [], contextOf())).resolves.toBe(100)
    expect(urls).toEqual(['http://127.0.0.1:1', 'http://127.0.0.1:2'])
  })

  it('says a contract\'s code is proven only at the block the suite named, and any other answer is the endpoint\'s word', async () => {
    serve({ eth_getCode: '0x6001', eth_getBalance: '0x5' })
    const proven = vi.fn()
    const named = createFixtureNodeProvider({ [CODE]: { endpoint: ENDPOINT, provenBlock: 77 } }, environment())
    await named.call(CODE, 'getCode', [ADDRESS, 'latest'], contextOf(proven))
    expect(proven).toHaveBeenCalledExactlyOnceWith(77)
    await named.call(CODE, 'getBalance', [ADDRESS, 'latest'], contextOf(proven))
    expect(proven).toHaveBeenCalledTimes(1)
    const unnamed = createFixtureNodeProvider({ [CODE]: { endpoint: ENDPOINT } }, environment())
    await unnamed.call(CODE, 'getCode', [ADDRESS, 'latest'], contextOf(proven))
    expect(proven).toHaveBeenCalledTimes(1)
  })

  it('is no node of the person\'s: it never says it serves a tunnel, and is never switched off', () => {
    const provider = createFixtureNodeProvider({ [CODE]: { endpoint: ENDPOINT } }, environment())
    expect(provider).not.toHaveProperty('servesTunnel')
    expect(provider).not.toHaveProperty('switchedOff')
  })
})

describe('the router asks the stand-in before every row of its code', () => {
  const row = (answer: unknown): CodeProvider => ({ id: 'row', name: 'row', where: 'this computer', codes: [CODE], call: async () => answer })

  it('answers from the endpoint while a row of the person\'s answers too, and from the row only for a code the suite does not list', async () => {
    const service = createStandardsService({ now: Date.now })
    serve({ eth_chainId: '0x1' })
    service.providers.add(row(5))
    service.providers.add(createFixtureNodeProvider({ [CODE]: { endpoint: ENDPOINT } }, environment(service)), { ahead: true })
    await expect(service.router.callInternal('internal:wallet', CODE, 'chainId', [], {})).resolves.toBe(1)
  })

  it('goes on to the rows when the endpoint cannot answer, so a row is asked after the fixture and never instead of it', async () => {
    const service = createStandardsService({ now: Date.now })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connection refused') }))
    service.providers.add(row(5))
    service.providers.add(createFixtureNodeProvider({ [CODE]: { endpoint: ENDPOINT } }, environment(service)), { ahead: true })
    await expect(service.router.callInternal('internal:wallet', CODE, 'chainId', [], {})).resolves.toBe(5)
  })
})
