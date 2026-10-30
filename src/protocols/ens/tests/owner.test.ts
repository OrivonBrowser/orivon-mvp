import { describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeFunctionResult, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { namehash } from 'viem/ens'
import { ResolutionError } from '../../resolution/records.js'
import { ENS_REGISTRY, NAME_WRAPPER, readNameOwner } from '../owner.js'
import type { Eip1193Provider, EthNetEntry } from '../eth-net-selection.js'

const registryAbi = parseAbi(['function owner(bytes32 node) view returns (address)'])
const wrapperAbi = parseAbi(['function ownerOf(uint256 id) view returns (address)'])
const PROVEN = 20_000_000n
const ALICE = `0x${'a1'.repeat(20)}`
const BOB = `0x${'b2'.repeat(20)}`
const ZERO = `0x${'00'.repeat(20)}`

interface Call { readonly to: string, readonly block: unknown }

/** A node that holds a registry and a wrapper: `registry` is what the registry names for a name, `wrapper` what the wrapper does. */
function node (held: { readonly registry: Hex, readonly wrapper?: Hex }): Eip1193Provider & { readonly calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    async request ({ method, params }) {
      if (method === 'eth_getBlockByNumber') return { number: toHex(PROVEN) }
      if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
      const [tx, block] = params as [{ to: string, data: Hex }, unknown]
      calls.push({ to: tx.to.toLowerCase(), block })
      if (tx.to.toLowerCase() === ENS_REGISTRY) {
        decodeFunctionData({ abi: registryAbi, data: tx.data })
        return encodeFunctionResult({ abi: registryAbi, functionName: 'owner', result: held.registry })
      }
      if (tx.to.toLowerCase() === NAME_WRAPPER) {
        decodeFunctionData({ abi: wrapperAbi, data: tx.data })
        return encodeFunctionResult({ abi: wrapperAbi, functionName: 'ownerOf', result: held.wrapper ?? ZERO as Hex })
      }
      throw new Error(`a call to ${tx.to}`)
    }
  }
}

const entry = (provider: Eip1193Provider, id = 'helios', proven = true): EthNetEntry => ({ id, name: id, proven, provider })

describe('who controls a .eth name', () => {
  it('is the account the registry names, read at the newest verified block', async () => {
    const provider = node({ registry: ALICE as Hex })
    const owner = await readNameOwner('bisq.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: ALICE, wrapped: false, block: Number(PROVEN), answeredBy: { id: 'helios', proven: true } })
    expect(provider.calls).toEqual([{ to: ENS_REGISTRY, block: toHex(PROVEN) }])
  })

  it('is the owner the wrapper holds when the registry names the NameWrapper, so a transfer inside the wrapper is seen', async () => {
    const provider = node({ registry: NAME_WRAPPER, wrapper: BOB as Hex })
    const owner = await readNameOwner('bisq.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: BOB, wrapped: true })
    expect(provider.calls.map((call) => call.to)).toEqual([ENS_REGISTRY, NAME_WRAPPER])
    expect(provider.calls.every((call) => call.block === toHex(PROVEN))).toBe(true)
  })

  it('is no answer for a name nobody owns, whether the registry or the wrapper says so', async () => {
    await expect(readNameOwner('nobody.eth', () => [entry(node({ registry: ZERO as Hex }))])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('gone.eth', () => [entry(node({ registry: NAME_WRAPPER, wrapper: ZERO as Hex }))])).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('passes a node that did not answer to the next, and ends at an answer about the name', async () => {
    const down: Eip1193Provider = { request: async () => { throw new ResolutionError('unavailable', 'still syncing') } }
    const second = node({ registry: ALICE as Hex })
    expect((await readNameOwner('bisq.eth', () => [entry(down, 'first'), entry(second, 'second')])).answeredBy.id).toBe('second')
    second.calls.length = 0
    const lying: Eip1193Provider = { request: async () => { throw new ResolutionError('unverifiable', 'the proof failed') } }
    await expect(readNameOwner('bisq.eth', () => [entry(lying), entry(second)])).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(second.calls).toEqual([])
  })

  it('reports an owner from a node that cannot prove its answers as unproven, never as proven', async () => {
    const owner = await readNameOwner('bisq.eth', () => [entry(node({ registry: ALICE as Hex }), 'rpc', false)])
    expect(owner.answeredBy.proven).toBe(false)
  })

  it('refuses a name that is not a .eth name before any node is asked, and reports no node as unavailable', async () => {
    const provider = node({ registry: ALICE as Hex })
    await expect(readNameOwner('example.com', () => [entry(provider)])).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(provider.calls).toEqual([])
    await expect(readNameOwner('bisq.eth', () => [])).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('asks for the node of the name it was given', async () => {
    const asked: string[] = []
    const provider: Eip1193Provider = {
      request: async ({ method, params }) => {
        if (method === 'eth_getBlockByNumber') return { number: toHex(PROVEN) }
        const [tx] = params as [{ data: Hex }]
        asked.push(tx.data)
        return encodeFunctionResult({ abi: registryAbi, functionName: 'owner', result: ALICE as Hex })
      }
    }
    await readNameOwner('bisq.eth', () => [entry(provider)])
    expect(asked[0]).toContain(namehash('bisq.eth').slice(2))
  })
})
