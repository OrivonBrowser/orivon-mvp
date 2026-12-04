// The host answering `name-records` told to follow no offchain lookup (`ccipRead` false): through the light client in this process and through a node
// main reaches, a name whose records are answered off the chain is `unavailable` in the words that say so, and no gateway is dialled for it.

import { afterEach, describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeErrorResult, encodeFunctionData, encodeFunctionResult, hexToBytes, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { OFFCHAIN_NOT_FOLLOWED } from '../../resolution/offchain-words.js'
import type { EthProviderEntry, FromHost, HostConfig, HostReplies, LightClientConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'

const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }
const NODE: EthProviderEntry = { kind: 'node', handle: 'n1', name: 'dRPC' }
const RESOLVER_ADDRESS = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const UNIVERSAL_RESOLVER = '0xeeeeeeee14d718c2b47d9923deab1335e144eeee'
const GATEWAY_URL = 'https://gateway.example/{sender}/{data}.json'

const universalResolverAbi = parseAbi([
  'function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)',
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'
])
const profileAbi = parseAbi([
  'function text(bytes32 node, string key) view returns (string)',
  'function multicall(bytes[] data) view returns (bytes[] results)'
])
const batchGatewayAbi = parseAbi(['function query((address sender, string[] urls, bytes data)[]) returns (bool[] failures, bytes[] responses)'])
const BATCH = encodeFunctionData({ abi: batchGatewayAbi, functionName: 'query', args: [[{ sender: RESOLVER_ADDRESS, urls: [GATEWAY_URL], data: '0xabcdef' }]] })
const LOOKUP = encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], BATCH, '0x12345678', '0x99'] })

/** What the Universal Resolver answers a multicall of the records of a name that holds none of them. */
function emptyAnswer (calldata: Hex): Hex {
  const { args } = decodeFunctionData({ abi: universalResolverAbi, data: calldata })
  const multicall = decodeFunctionData({ abi: profileAbi, data: (args as readonly [Hex, Hex, readonly string[]])[1] })
  if (multicall.functionName !== 'multicall') throw new Error('the records of a name are read in one multicall')
  const items = (multicall.args[0] as readonly Hex[]).map(() => encodeFunctionResult({ abi: profileAbi, functionName: 'text', result: '' }))
  return encodeFunctionResult({ abi: universalResolverAbi, functionName: 'resolveWithGateways', result: [encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: items }), RESOLVER_ADDRESS] })
}

/** The name `calldata` asks the Universal Resolver about, as the text of its DNS-encoded bytes. */
function nameIn (calldata: Hex): string {
  const { args } = decodeFunctionData({ abi: universalResolverAbi, data: calldata })
  return Buffer.from((args as readonly [Hex, Hex, readonly string[]])[0].slice(2), 'hex').toString('latin1')
}

const revert = (data: Hex): Error => Object.assign(new Error('execution reverted'), { code: 3, data })

interface Dialled { readonly gateway: string[], readonly lightCalls: string[] }

/** Whatever the light client was asked and whichever gateway the host dialled: `offchain.eth` keeps its records behind a lookup, any other name has none. */
function chain (): { readonly dialled: Dialled, readonly lightClient: LightClient } {
  const dialled: Dialled = { gateway: [], lightCalls: [] }
  return {
    dialled,
    lightClient: {
      serverReads: { request: async () => { throw new Error('no old history is read in this test') } },
      status: () => ({ state: 'off' }),
      provider: {
        request: async ({ method, params }) => {
          if (method === 'eth_getBlockByNumber') return { number: toHex(7) }
          if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
          const data = (params as [{ data: Hex }])[0].data
          dialled.lightCalls.push(nameIn(data))
          if (nameIn(data).includes('offchain')) throw revert(LOOKUP)
          return emptyAnswer(data)
        }
      }
    }
  }
}

const running: RunningHost[] = []
const pumps: Array<ReturnType<typeof setInterval>> = []
afterEach(() => {
  for (const host of running.splice(0)) host.server.close()
  for (const pump of pumps.splice(0)) clearInterval(pump)
})

const config = (overrides: Partial<HostConfig> = {}): HostConfig => ({ port: 0, lightClient: CONFIG, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: true, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...overrides })

function depsOver (dialled: Dialled, lightClient: LightClient, posted: FromHost[]): HostDeps {
  const dialledBy = (_label: string) => async (url: string): Promise<never> => {
    dialled.gateway.push(url)
    throw new Error('no gateway answers in this test')
  }
  return {
    fetch: dialledBy('fetch'),
    resolveHost: async () => ['93.184.216.34'],
    post: (message: FromHost) => { posted.push(message) },
    startLightClient: () => lightClient,
    fixturesAllowed: false,
    directFetch: dialledBy('direct'),
    ccipFetch: async (url: string) => await dialledBy('ccip')(url),
    recordFetch: dialledBy('record'),
    routedFetch: () => dialledBy('routed')
  } as unknown as HostDeps
}

async function started (overrides: Partial<HostConfig> = {}): Promise<{ host: RunningHost, dialled: Dialled, posted: FromHost[] }> {
  const { dialled, lightClient } = chain()
  const posted: FromHost[] = []
  const host = await startHost(config(overrides), depsOver(dialled, lightClient, posted))
  running.push(host)
  return { host, dialled, posted }
}

type CodeCall = Extract<FromHost, { type: 'code-call' }>
const codeCalls = (posted: readonly FromHost[]): CodeCall[] => posted.filter((message): message is CodeCall => message.type === 'code-call')

/** Main's side of a node that answers an `offchain.eth` call as a node told not to follow a lookup does: with the lookup's revert data. */
function answeringNodes (host: RunningHost, posted: readonly FromHost[]): void {
  const answered = new Set<number>()
  pumps.push(setInterval(() => {
    for (const call of codeCalls(posted)) {
      if (answered.has(call.id)) continue
      answered.add(call.id)
      if (call.fn === 'getBlock') { host.codeReply({ type: 'code-reply', id: call.id, ok: true, value: { number: 100 } }); continue }
      const data = toHex((call.args[0] as { data: Uint8Array }).data)
      host.codeReply({ type: 'code-reply', id: call.id, ok: true, value: nameIn(data).includes('offchain') ? { offchainLookup: hexToBytes(LOOKUP) } : { data: hexToBytes(emptyAnswer(data)) } })
    }
  }, 2))
}

const asked = async (host: RunningHost, name: string, ccipRead?: false): Promise<HostReplies['name-records']> =>
  await host.answer({ kind: 'name-records', name, ...(ccipRead === false && { ccipRead }) }) as HostReplies['name-records']

describe('the host answering a name lookup told to follow no offchain lookup, through the light client', () => {
  it('says the name is answered off the chain, asks the light client once, and dials no gateway', async () => {
    const { host, dialled } = await started()
    expect(await asked(host, 'offchain.eth', false)).toEqual({ ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED })
    expect(dialled.lightCalls).toHaveLength(1)
    expect(dialled.gateway).toEqual([])
  })

  it('follows the same lookup to its gateway when it is not told otherwise, so the refusal is the request\'s and not the fixture\'s', async () => {
    const { host, dialled } = await started()
    const reply = await asked(host, 'offchain.eth')
    expect(dialled.gateway.length).toBeGreaterThan(0)
    expect(JSON.stringify(reply)).not.toContain(OFFCHAIN_NOT_FOLLOWED)
  })

  it('answers a name whose records are onchain as it always does', async () => {
    const { host, dialled } = await started()
    expect(await asked(host, 'plain.eth', false)).toMatchObject({ ok: true })
    expect(dialled.gateway).toEqual([])
  })
})

describe('the host answering a name lookup told to follow no offchain lookup, through a node main reaches', () => {
  it('asks the node to follow nothing, says the name is answered off the chain, and dials no gateway', async () => {
    const { host, dialled, posted } = await started({ lightClient: undefined, lightClientOff: 'the light client is switched off', ethProviders: [NODE] })
    answeringNodes(host, posted)
    expect(await asked(host, 'offchain.eth', false)).toEqual({ ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED })
    const calls = codeCalls(posted).filter((call) => call.fn === 'call')
    expect(calls).toHaveLength(1)
    expect((calls[0]?.args[2] as { ccipRead: boolean }).ccipRead).toBe(false)
    expect(dialled.gateway).toEqual([])
  })

  it('tells the node to follow lookups when it is not told otherwise', async () => {
    const { host, posted } = await started({ lightClient: undefined, lightClientOff: 'the light client is switched off', ethProviders: [NODE] })
    answeringNodes(host, posted)
    await asked(host, 'offchain.eth')
    expect(codeCalls(posted).filter((call) => call.fn === 'call').some((call) => (call.args[2] as { ccipRead: boolean }).ccipRead)).toBe(true)
  })
})
