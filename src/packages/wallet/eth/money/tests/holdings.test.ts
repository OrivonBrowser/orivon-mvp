import { describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeFunctionResult, parseAbi } from 'viem'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { MULTICALL3 } from '../../../../../wallet/eth/eth-token-calls.js'
import { chain, hex, moneyOver, PAYEE, PAYER, USDC, USDC_SEPOLIA, word } from './support.js'
import type { Answer, Chain } from './support.js'

const multicall = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

/** Multicall3 answering `each` token units for every address it is asked about, per token contract (lower case); a token left out fails the call. */
const tokens = (held: Record<string, bigint>): Answer => ([transaction]) => {
  const { to, data } = transaction as { to: string, data: Uint8Array }
  expect(to).toBe(MULTICALL3)
  const [calls] = decodeFunctionData({ abi: multicall, data: `0x${bytesToHex(data)}` }).args as unknown as [Array<{ target: string }>]
  const units = held[(calls[0]?.target ?? '').toLowerCase()]
  if (units === undefined) throw new Error('no such token')
  const results = calls.map(() => ({ success: true, returnData: `0x${bytesToHex(word(units))}` as const }))
  return { data: hexToBytes(encodeFunctionResult({ abi: multicall, functionName: 'aggregate3', result: results }).slice(2)) }
}

const sources = [{ path: 'a', address: PAYER }, { path: 'b', address: PAYEE.toLowerCase() }]

const holdings = async (world: Chain, assets: string[], from: unknown = sources): Promise<unknown> => await moneyOver(world)('holdings', 'ETH_0_1', from, assets)

describe('what the addresses hold', () => {
  it('sums Ether address by address and each token in one batched call, asked with proof, with a price for one ether', async () => {
    const world = chain({ getBalance: ([address]) => hex(address === PAYER ? 3n : 4n), call: tokens({ [USDC.toLowerCase()]: 25n }), price: () => ({ price: '2500.12' }) })
    expect(await holdings(world, ['ETH', 'USDC'])).toEqual([{ asset: 'ETH', units: '7', usd: '2500.12', proven: true }, { asset: 'USDC', units: '50', proven: true }])
    expect(world.calls.filter((each) => each.fn === 'call')).toHaveLength(1)
    expect(world.calls.find((each) => each.fn === 'call')?.args.slice(1)).toEqual(['latest', { ccipRead: false }])
    expect(world.calls.find((each) => each.fn === 'price')).toMatchObject({ code: 'ETH_PRICE_0_1', args: ['USD'] })
  })

  it('reads at most six addresses at a time, so the router\'s limit of calls in flight is never reached', async () => {
    let flying = 0
    let most = 0
    const world = chain({
      getBalance: async () => {
        most = Math.max(most, ++flying)
        await new Promise((resolve) => setImmediate(resolve))
        flying -= 1
        return hex(1n)
      }
    })
    const many = Array.from({ length: 40 }, (_, at) => ({ path: String(at), address: `0x${(at + 1).toString(16).padStart(40, '0')}` }))
    expect(await holdings(world, ['ETH'], many)).toMatchObject([{ asset: 'ETH', units: '40' }])
    expect(most).toBe(6)
  })

  it('says unproven when a node did not check what it answered', async () => {
    const world = chain({ call: tokens({ [USDC.toLowerCase()]: 1n }) })
    world.proves = false
    expect(await holdings(world, ['ETH', 'USDC'])).toMatchObject([{ asset: 'ETH', proven: false }, { asset: 'USDC', proven: false }])
  })

  it('leaves out an asset whose read failed, never answering zero, and a price that could not be read', async () => {
    const world = chain({ call: tokens({ [USDC.toLowerCase()]: 9n }), price: () => ({ price: 'much' }) })
    expect(await holdings(world, ['ETH', 'USDC', 'DAI'])).toEqual([{ asset: 'ETH', units: '2000000000000000000', proven: true }, { asset: 'USDC', units: '18', proven: true }])
    const failing = chain({ getBalance: () => { throw new Error('down') }, call: tokens({ [USDC.toLowerCase()]: 9n }) })
    expect(await holdings(failing, ['ETH', 'USDC'])).toEqual([{ asset: 'USDC', units: '18', proven: true }])
    const without = chain({})
    without.missing.add('ETH_NET_0_1_READONLY')
    expect(await holdings(without, ['ETH'])).toEqual([])
  })

  it('reads only the assets of the chain the reads answer on: Sepolia\'s while they answer on Sepolia, without a price', async () => {
    const world = chain({ chainId: () => 11155111, call: tokens({ [USDC_SEPOLIA.toLowerCase()]: 2n }), price: () => ({ price: '1' }) })
    expect(await holdings(world, ['ETH', 'USDC', 'ETH@sepolia', 'USDC@sepolia'])).toEqual([{ asset: 'ETH@sepolia', units: '2000000000000000000', proven: true }, { asset: 'USDC@sepolia', units: '4', proven: true }])
    expect(await holdings(chain({}), ['ETH@sepolia'])).toEqual([])
  })

  it('reads nothing for no readable address or asset, and asks an address given twice once', async () => {
    const world = chain({})
    expect(await holdings(world, ['ETH'], [{ path: 'a', address: 'bc1q' }])).toEqual([])
    expect(await holdings(world, ['BTC'])).toEqual([])
    expect(world.calls).toEqual([])
    expect(await holdings(world, ['ETH', 'ETH'], [...sources, sources[0]])).toEqual([{ asset: 'ETH', units: '2000000000000000000', proven: true }])
  })
})
