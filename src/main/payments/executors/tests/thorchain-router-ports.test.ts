import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../../broker/policy/principal.js'
import { LegError } from '../executor.js'
import { PortError } from '../ports.js'
import type { RouterPortsDeps } from '../router-ports.js'
import { createThorchainPorts } from '../thorchain-router-ports.js'

const SITE = 'https://shop.eth'
const PAYER = { origin: SITE, sender: 7 }
const signal = new AbortController().signal

interface Seen { principal: string, code: string, fn: string, args: readonly unknown[], options: { onBehalfOf?: string, sender?: number } }

function rig (answer: (seen: Seen) => unknown) {
  const seen: Seen[] = []
  const ports = createThorchainPorts({
    callInternal: (async (principal: string, code: string, fn: string, args: readonly unknown[], options: Seen['options']) => {
      const call = { principal, code, fn, args, options }
      seen.push(call)
      const result = answer(call)
      if (result instanceof Error) throw result
      return result
    }) as RouterPortsDeps['callInternal'],
    provenRead: async () => ({ value: null, proven: true }),
    ownBitcoinAddresses: async (receive) => [receive]
  })(SITE)
  return { ports, seen }
}

const quoteAnswer = {
  expectedAmountOut: '123', fees: { asset: 'ETH.ETH', affiliate: '0', outbound: '1', liquidity: '2', total: '3', slippageBps: 4, totalBps: 5 }, expiresAt: 1_800_000_100,
  inboundAddress: 'bc1qvault', router: null, memo: '=:ETH.ETH:0xabc:100', dustThreshold: '10000', recommendedMinAmountIn: '20000', recommendedGasRate: '5', gasRateUnits: 'satsperbyte',
  inboundConfirmationSeconds: 600, outboundDelaySeconds: 30, totalSwapSeconds: 700
}
const vaultAnswer = { chain: 'BTC', address: 'bc1qvault', router: null, halted: false, globalTradingPaused: false, chainTradingPaused: false, chainLpActionsPaused: false, gasRate: '5', gasRateUnits: 'satsperbyte', outboundFee: '1', dustThreshold: '10000' }

describe('the THORNode and wallet ports', () => {
  it('asks the node standard as the payments principal on behalf of the paying site and reads the answers back as bigints', async () => {
    const r = rig(({ fn }) => fn === 'quote' ? quoteAnswer : fn === 'inboundAddresses' ? [vaultAnswer] : fn === 'depositStatus' ? null : undefined)
    const quote = await r.ports.thornode.quote({ from: 'BTC.BTC', to: 'ETH.ETH', amount: 5n, destination: '0xabc' }, signal)
    expect(quote.expectedAmountOut).toBe(123n)
    expect(quote.fees.total).toBe(3n)
    expect(quote.memo).toBe('=:ETH.ETH:0xabc:100')
    expect((await r.ports.thornode.inboundAddresses(signal))[0]?.gasRate).toBe(5n)
    expect(await r.ports.thornode.depositStatus('abc', signal)).toBeNull()
    expect(r.seen[0]?.args).toEqual([{ fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '5', destination: '0xabc' }])
    for (const call of r.seen) {
      expect(call.principal).toBe(PAYMENTS_PRINCIPAL)
      expect(call.code).toBe('THORNODE_NET_0_1')
      expect(call.options.onBehalfOf).toBe(SITE)
    }
  })

  it('reads a malformed answer as a service that is unavailable', async () => {
    const bad = rig(({ fn }) => fn === 'quote' ? { ...quoteAnswer, expectedAmountOut: 123 } : [{ ...vaultAnswer, halted: 'no' }])
    await expect(bad.ports.thornode.quote({ from: 'BTC.BTC', to: 'ETH.ETH', amount: 5n }, signal)).rejects.toBeInstanceOf(PortError)
    await expect(bad.ports.thornode.inboundAddresses(signal)).rejects.toBeInstanceOf(PortError)
    const broken = rig(() => failing())
    await expect(broken.ports.thornode.depositStatus('abc', signal)).rejects.toBeInstanceOf(PortError)
  })

  it('asks the wallet for a deposit as the paying person, and reads a refused build as a refusal and not an outage', async () => {
    const psbt = Uint8Array.of(1, 2, 3)
    const ok = rig(() => ({ psbt, changeAddress: 'bc1qchange' }))
    const built = await ok.ports.buildDeposit([{ address: 'bc1qvault', amountSats: 5n }, { data: Uint8Array.of(9) }] as never, 3, [], PAYER, signal)
    expect(built).toEqual({ psbt, changeAddress: 'bc1qchange' })
    expect(ok.seen[0]).toMatchObject({ principal: PAYMENTS_PRINCIPAL, code: 'BTC_0_1', fn: 'buildTransaction', options: { onBehalfOf: SITE, sender: 7 } })
    const refused = rig(() => Object.assign(new Error('x'), { code: 'invalid' }))
    const error = await refused.ports.buildDeposit([] as never, 3, [], PAYER, signal).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LegError)
    expect((error as LegError).kind).toBe('refused')
    const malformed = rig(() => ({ psbt: 'no', changeAddress: null }))
    await expect(malformed.ports.buildDeposit([] as never, 3, [], PAYER, signal)).rejects.toBeInstanceOf(PortError)
  })
})

function failing (): Error { return Object.assign(new Error('x'), { code: 'unavailable' }) }
