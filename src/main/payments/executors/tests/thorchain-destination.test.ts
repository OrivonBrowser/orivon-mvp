import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { BTC_DESTINATION, ETH_DESTINATION } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { LegError } from '../executor.js'
import { thorRig } from './thorchain-rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
/** The first bytes of a contract's code: any code at all. */
const CONTRACT = Uint8Array.of(0x60, 0x80, 0x60, 0x40)

const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

describe('an Ether payout from THORChain', () => {
  const request = { from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }

  it('is refused before anything is signed when the destination holds code, which the router\'s 2300-gas send cannot reach', async () => {
    const r = thorRig()
    const leg = await r.confirm(request, ETH_DESTINATION)
    r.chain.code.set(ETH_DESTINATION.toLowerCase(), CONTRACT)
    const error = await refusal(r.executor().start(leg, r.signal))
    expect(error.kind).toBe('refused')
    expect(error.reason).toMatch(/contract/)
    expect(r.chain.codeReads).toContain(ETH_DESTINATION)
    expect(r.btc.world.signs).toBe(0)
    expect(r.chain.asked).toEqual([])
  })

  it('goes on to a deposit when the destination is an account, having read its code at prepare and again at begin', async () => {
    const r = thorRig()
    const state = await r.executor().start(await r.confirm(request, ETH_DESTINATION), r.signal)
    expect(state.phase).toBe('signed')
    expect(r.chain.codeReads.filter((address) => address === ETH_DESTINATION)).toHaveLength(2)
  })

  it('is a leg that did not start, with nothing signed, when the code cannot be read', async () => {
    const r = thorRig()
    const leg = await r.confirm(request, ETH_DESTINATION)
    r.chain.codeFails = true
    const error = await refusal(r.executor().start(leg, r.signal))
    expect(error.kind).toBe('unavailable')
    expect(r.btc.world.signs).toBe(0)
  })
})

describe('a payout that is not Ether', () => {
  it('asks nothing of the destination: a token the router could not send reverts, and Bitcoin has no contracts', async () => {
    const toToken = thorRig()
    toToken.chain.code.set(ETH_DESTINATION.toLowerCase(), CONTRACT)
    const state = await toToken.executor().start(await toToken.confirm({ from: BITCOIN_ASSET, to: USDC, amount: 100_000_000n }, ETH_DESTINATION), toToken.signal)
    expect(state.phase).toBe('signed')
    expect(toToken.chain.codeReads).toEqual([])

    const toBitcoin = thorRig()
    await toBitcoin.executor().start(await toBitcoin.confirm({ from: ETH, to: BITCOIN_ASSET, amount: 50_000n }, BTC_DESTINATION), toBitcoin.signal)
    expect(toBitcoin.chain.codeReads).toEqual([])
  })
})
