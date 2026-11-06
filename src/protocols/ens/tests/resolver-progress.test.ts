import { describe, expect, it } from 'vitest'
import { encodeFunctionResult, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { ResolutionError } from '../../resolution/records.js'
import { createEnsResolver } from '../resolver.js'
import type { CcipRequest, Eip1193Provider } from '../resolver.js'
import { heliosEntry } from '../eth-net-selection.js'
import type { EthNetEntry } from '../eth-net-selection.js'

const resolverAbi = parseAbi(['function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)'])
const profileAbi = parseAbi(['function contenthash(bytes32 node) view returns (bytes)', 'function multicall(bytes[] data) view returns (bytes[] results)'])
const RESOLVER_ADDRESS = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const BLOCK = 21_234_567n
const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode('site')))
const IPFS_CONTENTHASH = toHex(new Uint8Array([0xe3, 0x01, ...cid.bytes]))
const noCcip: CcipRequest = async () => { throw new Error('no offchain lookup expected') }

/** A node that proves BLOCK and answers every read with a contenthash and nothing else; `onBlock` runs when the block is asked for, with the request's report. */
function node (onBlock: (report: ((line: string) => void) | undefined) => Promise<void> = async () => {}): Eip1193Provider {
  return {
    async request ({ method, report }) {
      if (method === 'eth_getBlockByNumber') {
        await onBlock(report)
        return { number: toHex(BLOCK) }
      }
      if (method === 'eth_call') {
        const empty = '0x' as Hex
        const answers = [encodeFunctionResult({ abi: profileAbi, functionName: 'contenthash', result: IPFS_CONTENTHASH }), ...Array.from({ length: 8 }, () => empty)]
        const result = encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: answers })
        return encodeFunctionResult({ abi: resolverAbi, functionName: 'resolveWithGateways', result: [result, RESOLVER_ADDRESS] })
      }
      throw new Error(`unexpected ${method}`)
    }
  }
}

function resolveWith (entries: readonly EthNetEntry[]) {
  const lines: string[] = []
  const resolver = createEnsResolver({ ethNet: () => entries, ccipRequest: noCcip })
  return { lines, resolve: async (name = 'vitalik.eth') => await resolver.resolve(name, undefined, (line) => { lines.push(line) }) }
}

describe('what the ENS resolver reports of a name', () => {
  it('names the node it asks, then the block it read at and who proved it', async () => {
    const { lines, resolve } = resolveWith([heliosEntry(node())])
    expect(await resolve()).toHaveLength(1)
    expect(lines).toEqual([
      'Asking Helios for the latest Ethereum block',
      'Reading the records at block 21,234,567 (proven by Helios)'
    ])
  })

  it('says plainly that a node which proves nothing did not prove the block', async () => {
    const { lines, resolve } = resolveWith([{ id: 'n1', name: 'dRPC', proven: false, provider: node() }])
    await resolve()
    expect(lines.at(-1)).toBe('Reading the records at block 21,234,567 (dRPC does not prove it)')
  })

  it('hands the node the report while it waits for the block, so a light client can say it is syncing', async () => {
    let handed: ((line: string) => void) | undefined
    const { lines, resolve } = resolveWith([heliosEntry(node(async (report) => { handed = report; report?.('Helios is syncing with the Ethereum network') }))])
    await resolve()
    expect(handed).toBeTypeOf('function')
    expect(lines.slice(0, 2)).toEqual(['Asking Helios for the latest Ethereum block', 'Helios is syncing with the Ethereum network'])
  })

  it('says it moves on when a node does not answer, and names the next one', async () => {
    const failing: Eip1193Provider = { request: async () => { throw new ResolutionError('not-synced', 'still syncing') } }
    const { lines, resolve } = resolveWith([{ id: 'n1', name: 'First node', proven: false, provider: failing }, { id: 'n2', name: 'Second node', proven: false, provider: node() }])
    await resolve()
    expect(lines).toEqual([
      'Asking First node for the latest Ethereum block',
      'First node did not answer; asking the next Ethereum node',
      'Asking Second node for the latest Ethereum block',
      'Reading the records at block 21,234,567 (Second node does not prove it)'
    ])
  })

  it('does not say it is moving on after the last node', async () => {
    const failing: Eip1193Provider = { request: async () => { throw new ResolutionError('not-synced', 'still syncing') } }
    const { lines, resolve } = resolveWith([{ id: 'n1', name: 'Only node', proven: false, provider: failing }])
    await expect(resolve()).rejects.toMatchObject({ failure: 'not-synced' })
    expect(lines).toEqual(['Asking Only node for the latest Ethereum block'])
  })

  it('does not let a node that was given up on write over the line of the node asked next', async () => {
    const sleep = async (ms: number): Promise<void> => await new Promise((resolve) => setTimeout(resolve, ms))
    // The first node ignores the abort and proves its block after its share of the time, while the second is still reading.
    const late: Eip1193Provider = {
      request: async ({ method }) => {
        if (method === 'eth_getBlockByNumber') { await sleep(300); return { number: toHex(BLOCK + 1n) } }
        throw new Error(`unexpected ${method}`)
      }
    }
    const slowCall: Eip1193Provider = { request: async (args) => { if (args.method === 'eth_call') await sleep(300); return await node().request(args) } }
    const lines: string[] = []
    const resolver = createEnsResolver({ ethNet: () => [heliosEntry(late), { id: 'n2', name: 'dRPC', proven: false, provider: slowCall }], ccipRequest: noCcip, budgetMs: () => 400 })
    await resolver.resolve('vitalik.eth', undefined, (line) => { lines.push(line) })
    await sleep(150)
    expect(lines).toEqual([
      'Asking Helios for the latest Ethereum block',
      'Helios did not answer; asking the next Ethereum node',
      'Asking dRPC for the latest Ethereum block',
      'Reading the records at block 21,234,567 (dRPC does not prove it)'
    ])
  })

  it('works when nobody watches the load', async () => {
    const resolver = createEnsResolver({ ethNet: () => [heliosEntry(node())], ccipRequest: noCcip })
    expect(await resolver.resolve('vitalik.eth')).toHaveLength(1)
  })
})
