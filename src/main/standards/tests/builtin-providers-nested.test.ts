// A read an integration makes inside the call of a site or an app follows the route of the party the chain serves, never the route of the
// integration that made it: the host is told the root caller's origin, and a root that is a routed app is not answered.

import { describe, expect, it, vi } from 'vitest'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createDataFetchProvider } from '../builtin-providers/data-fetch.js'
import { createEthNetProvider } from '../builtin-providers/eth-net.js'
import { createIpfsProvider } from '../builtin-providers/ipfs.js'
import { createEnsNamesProvider } from '../builtin-providers/names.js'
import { createWeb3ScoreProvider } from '../builtin-providers/web3-score.js'
import { createSwarmProvider } from '../builtin-providers/swarm.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standard-router.js'

const SHOP = 'https://shop.example'
const RESOLVER = 'integration:https://resolver.example#res'
const APP = 'https://app.example'
const NOW = 1_000_000
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const KEY = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'
const ADDRESS = '0x00000000000000000000000000000000000000aa'
const TXID = 'A'.repeat(43)
const ctx: ProviderContext = { depth: 2, deadlineAt: NOW + 20_000, signal: new AbortController().signal }

const envFor = (parties: ServedParties, routed: (origin: string) => boolean = () => false): BuiltinEnvironment => ({ now: () => NOW, partiesOf: (context) => context === ctx ? parties : undefined, routedApp: routed })

function verifierOf (): { [K in keyof BuiltinVerifier]: ReturnType<typeof vi.fn> & BuiltinVerifier[K] } {
  const ethOk: EthRpcReply = { ok: true, result: '0x1', answeredBy: { provider: 'helios', proven: true } }
  const bytes = { ok: true as const, bytes: new Uint8Array([1]) }
  return {
    verifierEthRpc: vi.fn(async () => ethOk), verifierIpfsGet: vi.fn(async () => bytes), verifierIpfsStat: vi.fn(async () => ({ ok: true as const, kind: 'file' as const, size: 1 })), verifierIpfsBlock: vi.fn(async () => bytes), verifierIpfsProviders: vi.fn(async () => ({ ok: true as const, providers: { count: 0, complete: true, peers: [] } })), verifierIpnsRecord: vi.fn(async () => ({ ok: true as const, answer: { state: 'none' as const } })), verifierIpfsAdd: vi.fn(async () => ({ ok: true as const, cid: CID })),
    verifierIpfsPin: vi.fn(async () => ({ ok: true as const, pin: { cid: CID } })), verifierIpfsPins: vi.fn(async () => ({ ok: true as const, pins: [] })),
    verifierSwarmGet: vi.fn(async () => bytes), verifierSwarmFeedGet: vi.fn(async () => bytes), verifierIpnsGet: vi.fn(async () => bytes),
    verifierIpnsResolve: vi.fn(async () => ({ ok: true as const, cid: CID, sequence: 1 })), verifierRecordFetch: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([1]), identity: `arw:${TXID}` })),
    verifierNameRecords: vi.fn(async () => ({ ok: true as const, ownerDefault: null, records: [], provenance: { by: 'Helios', proven: true } }))
  } as never
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

/** Every call a built-in provider answers through the host, with the argument where the host is told which origin's route to follow. */
function calls (verifier: ReturnType<typeof verifierOf>, env: BuiltinEnvironment): Array<{ name: string, run: () => Promise<unknown>, host: ReturnType<typeof vi.fn>, origin: (call: unknown[]) => unknown }> {
  const at = (index: number) => (call: unknown[]): unknown => call[index]
  const ipfs: CodeProvider = createIpfsProvider(verifier, env)
  return [
    { name: 'ipfs get', run: async () => await ipfs.call('IPFS_0_1', 'get', [CID], ctx), host: verifier.verifierIpfsGet, origin: at(5) },
    { name: 'ipfs stat', run: async () => await ipfs.call('IPFS_0_1', 'stat', [CID], ctx), host: verifier.verifierIpfsStat, origin: at(4) },
    { name: 'ipfs block', run: async () => await ipfs.call('IPFS_0_3', 'block', [CID], ctx), host: verifier.verifierIpfsBlock, origin: at(4) },
    { name: 'ipfs providers', run: async () => await ipfs.call('IPFS_0_3', 'providers', [CID], ctx), host: verifier.verifierIpfsProviders, origin: at(5) },
    { name: 'ipns nameRecord', run: async () => await ipfs.call('IPFS_0_3', 'nameRecord', [KEY], ctx), host: verifier.verifierIpnsRecord, origin: at(3) },
    { name: 'ipfs add', run: async () => await ipfs.call('IPFS_0_1', 'add', [new Uint8Array([1])], ctx), host: verifier.verifierIpfsAdd, origin: at(3) },
    { name: 'ipfs pin', run: async () => await ipfs.call('IPFS_0_1', 'pin', [CID], ctx), host: verifier.verifierIpfsPin, origin: at(4) },
    { name: 'ipfs unpin', run: async () => await ipfs.call('IPFS_0_1', 'unpin', [CID], ctx), host: verifier.verifierIpfsPin, origin: at(4) },
    { name: 'ipfs pins', run: async () => await ipfs.call('IPFS_0_1', 'pins', [], ctx), host: verifier.verifierIpfsPins, origin: at(2) },
    { name: 'ipns nameGet', run: async () => await ipfs.call('IPFS_0_3', 'nameGet', [KEY], ctx), host: verifier.verifierIpnsGet, origin: at(5) },
    { name: 'ipns resolve', run: async () => await ipfs.call('IPFS_0_3', 'resolve', [KEY], ctx), host: verifier.verifierIpnsResolve, origin: at(3) },
    { name: 'swarm feedGet', run: async () => await createSwarmProvider(verifier, env).call('SWARM_0_3', 'feedGet', ['ab'.repeat(32)], ctx), host: verifier.verifierSwarmFeedGet, origin: at(5) },
    { name: 'swarm get', run: async () => await createSwarmProvider(verifier, env).call('SWARM_0_1', 'get', ['ab'.repeat(32)], ctx), host: verifier.verifierSwarmGet, origin: at(5) },
    { name: 'record fetch', run: async () => await createDataFetchProvider(verifier, env).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], ctx), host: verifier.verifierRecordFetch, origin: at(6) },
    { name: 'name records', run: async () => await createEnsNamesProvider(verifier, env).call('NAMES_0_1', 'resolve', ['bisq.eth'], ctx), host: verifier.verifierNameRecords, origin: at(0) },
    { name: 'eth getBalance', run: async () => await createEthNetProvider(verifier, env).call('ETH_NET_0_1', 'getBalance', [ADDRESS], ctx), host: verifier.verifierEthRpc, origin: at(0) }
  ]
}

describe('a read an integration makes inside a call', () => {
  it('follows the route of the site the chain serves, not the integration\'s own', async () => {
    const verifier = verifierOf()
    for (const call of calls(verifier, envFor({ caller: RESOLVER, onBehalfOf: SHOP }))) {
      await call.run()
      expect(call.origin(call.host.mock.calls.at(-1) as unknown[]), call.name).toBe(SHOP)
    }
  })

  it('keeps the integration as the principal whose space the work happens in', async () => {
    const verifier = verifierOf()
    await createIpfsProvider(verifier, envFor({ caller: RESOLVER, onBehalfOf: SHOP })).call('IPFS_0_1', 'get', [CID], ctx)
    expect(verifier.verifierIpfsGet.mock.calls[0]?.[0]).toBe(RESOLVER)
    await createDataFetchProvider(verifier, envFor({ caller: RESOLVER, onBehalfOf: SHOP })).call('DATA_GATHERING_0_1', 'fetch', ['arw', TXID], ctx)
    expect(verifier.verifierRecordFetch.mock.calls[0]?.[0]).toBe(RESOLVER)
  })

  it('follows the integration\'s own origin when the chain serves no one else, and the browser\'s own caller has none', async () => {
    const verifier = verifierOf()
    for (const call of calls(verifier, envFor({ caller: RESOLVER }))) {
      await call.run()
      expect(call.origin(call.host.mock.calls.at(-1) as unknown[]), call.name).toBe('https://resolver.example')
    }
    const internal = verifierOf()
    for (const call of calls(internal, envFor({ caller: 'internal:verifier', onBehalfOf: SHOP }))) {
      await call.run()
      expect(call.origin(call.host.mock.calls.at(-1) as unknown[]), call.name).toBe(SHOP)
    }
  })

  it('is answered unavailable, and the host never asked, when the chain serves an app the person routed', async () => {
    const verifier = verifierOf()
    for (const call of calls(verifier, envFor({ caller: RESOLVER, onBehalfOf: APP }, (origin) => origin === APP))) {
      expect(await failure(call.run()), call.name).toBe('unavailable')
    }
    for (const request of Object.values(verifier)) expect(request).not.toHaveBeenCalled()
  })

  it('asks whether each party of the chain is a routed app, the integration and the site it serves', async () => {
    const verifier = verifierOf()
    const asked: string[] = []
    const env = envFor({ caller: RESOLVER, onBehalfOf: SHOP }, (origin) => { asked.push(origin); return false })
    expect(await createIpfsProvider(verifier, env).call('IPFS_0_1', 'get', [CID], ctx)).toEqual(new Uint8Array([1]))
    expect(asked).toEqual(['https://resolver.example', SHOP])
  })

  it('looks a score up on the route of the site the chain serves, and of the integration only when it serves no one else', async () => {
    const websiteScore = vi.fn(async () => ({ provider: null, level: 'unknown' }))
    const lookup = { websiteScore } as never
    await createWeb3ScoreProvider(lookup, envFor({ caller: RESOLVER, onBehalfOf: SHOP })).call('WEB3_SCORE_0_1', 'websiteScore', ['bisq.eth'], ctx)
    await createWeb3ScoreProvider(lookup, envFor({ caller: RESOLVER })).call('WEB3_SCORE_0_1', 'websiteScore', ['bisq.eth'], ctx)
    expect(websiteScore.mock.calls.map((call) => (call as unknown[])[0])).toEqual([SHOP, 'https://resolver.example'])
  })
})
