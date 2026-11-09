import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { fundingOf } from '../../../../payments/network-fee.js'
import { BTC_DESTINATION, ETH_DESTINATION } from '../../../../payments/facilitators/tests/thorchain-support.js'
import type { Leg } from '../../../../payments/types.js'
import type { ConfirmedLeg } from '../executor.js'
import { FeeNotCovered, LegError } from '../executor.js'
import { BIP86, ownAddress } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import { COIN_TXID, thorRig } from './thorchain-rig.js'
import { BTC_ADDRESS, BTC_FUNDS, FEES } from './rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')

const NOT_COVERED = /hold enough for this payment and its network fee/

/** Whether an executor's start passed the check of what the Account holds: it signed, or was stopped by anything but that check. */
async function covered (start: () => Promise<unknown>): Promise<boolean> {
  try {
    await start()
    return true
  } catch (error) {
    if (error instanceof LegError && NOT_COVERED.test(error.reason)) return false
    return true
  }
}

/** The least `n` in `[low, high]` for which `accepts(n)`, when it holds from some point up. */
async function least (low: bigint, high: bigint, accepts: (n: bigint) => Promise<boolean>): Promise<bigint> {
  let [from, to] = [low, high]
  while (from < to) {
    const middle = (from + to) / 2n
    if (await accepts(middle)) to = middle
    else from = middle + 1n
  }
  return from
}

const planned = (leg: Leg, holdings: Parameters<typeof fundingOf>[1]): boolean => fundingOf([leg], holdings).kind === 'funded'

describe('a THORChain deposit of Ether', () => {
  const GAS_PRICE = FEES.maxFeePerGas

  async function setup () {
    const r = thorRig()
    const confirmed: ConfirmedLeg = await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: 100_000n }, BTC_DESTINATION)
    return { r, confirmed, input: confirmed.leg.input }
  }

  it('is not offered to an Account that holds exactly the deposit, and is refused with the network fee named when it is asked anyway', async () => {
    const { r, confirmed, input } = await setup()
    expect(planned(confirmed.leg, [{ asset: ETH, balance: input }])).toBe(false)
    r.eth.world.coin = input
    const error = await r.executor().start(confirmed, r.signal).then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(LegError)
    expect((error as LegError).reason).toMatch(NOT_COVERED)
  })

  it('is never offered and then refused for the fee: the executor needs less than the planner holds back, and the two are fixed numbers of gas', async () => {
    const { r, confirmed, input } = await setup()
    const offered = await least(input, input + 10n ** 18n, async (balance) => planned(confirmed.leg, [{ asset: ETH, balance }]))
    const accepted = await least(input, input + 10n ** 18n, async (balance) => {
      r.eth.world.coin = balance
      return await covered(async () => await r.executor().start(confirmed, r.signal))
    })
    // The planner holds back the most gas a deposit may be given (250,000); the executor needs the node's estimate and a quarter more (65,000 for the rig's 52,000).
    expect(offered).toBe(input + 250_000n * GAS_PRICE)
    expect(accepted).toBe(input + 65_000n * GAS_PRICE)
    expect(accepted <= offered).toBe(true)
  })
})

describe('a THORChain deposit of a token', () => {
  it('is offered at exactly the Ether the allowance and the deposit are given, which the executor needs too', async () => {
    const r = thorRig()
    const confirmed = await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: 100_000n }, BTC_DESTINATION)
    const { input } = confirmed.leg
    const holdings = (ether: bigint): Parameters<typeof fundingOf>[1] => [{ asset: USDC, balance: input }, { asset: ETH, balance: ether }]
    const offered = await least(0n, 10n ** 18n, async (ether) => planned(confirmed.leg, holdings(ether)))
    const accepted = await least(0n, 10n ** 18n, async (ether) => {
      r.eth.world.coin = ether
      return await covered(async () => await r.executor().start(confirmed, r.signal))
    })
    expect(offered).toBe(320_000n * FEES.maxFeePerGas)
    expect(accepted).toBe(offered)
  })
})

describe('a THORChain deposit of Bitcoin', () => {
  async function setup () {
    const r = thorRig()
    const confirmed = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, ETH_DESTINATION)
    return { r, confirmed, input: confirmed.leg.input }
  }
  const coinOf = (sats: bigint) => [{ txid: COIN_TXID, index: 0, sats: Number(sats), address: BTC_ADDRESS }]

  it('is not offered to an Account whose one coin is exactly the deposit, and is refused with the network fee named before a build is asked for', async () => {
    const { r, confirmed, input } = await setup()
    expect(planned(confirmed.leg, [{ asset: BITCOIN_ASSET, balance: input, coins: { sats: [Number(input)], kind: 'p2wpkh' } }])).toBe(false)
    r.btc.world.coins = coinOf(input)
    const error = await r.executor().start(confirmed, r.signal).then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(LegError)
    expect((error as LegError).reason).toMatch(NOT_COVERED)
    expect(r.chain.asked).toEqual([])
  })

  it('is refused in words that name the coins, not the network fee, when the Account\'s coins sit at addresses of both kinds', async () => {
    const { r, confirmed } = await setup()
    r.btc.world.coins = [
      { txid: COIN_TXID, index: 0, sats: Number(BTC_FUNDS), address: BTC_ADDRESS },
      { txid: COIN_TXID, index: 1, sats: Number(BTC_FUNDS), address: ownAddress(BIP86(0), 'p2tr') }
    ]
    const error = await r.executor().start(confirmed, r.signal).then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(LegError)
    expect(error).not.toBeInstanceOf(FeeNotCovered)
    expect((error as LegError).reason).toMatch(/addresses of both kinds/)
    expect(r.chain.asked).toEqual([])
  })

  it('is never offered and then refused for the fee: the planner prices the vault as the largest output, so it holds back at most a few virtual bytes more', async () => {
    const { r, confirmed, input } = await setup()
    const offered = await least(input, input + 100_000n, async (sats) => planned(confirmed.leg, [{ asset: BITCOIN_ASSET, balance: sats, coins: { sats: [Number(sats)], kind: 'p2wpkh' } }]))
    const accepted = await least(input, input + 100_000n, async (sats) => {
      r.btc.world.coins = coinOf(sats)
      return await covered(async () => await r.executor().start(confirmed, r.signal))
    })
    // The data output the build was asked for is the memo itself; the planner prices it at the largest memo there is.
    r.btc.world.coins = coinOf(BTC_FUNDS)
    await r.executor().start(confirmed, r.signal)
    const asked = r.chain.asked.at(-1)?.find((output) => 'data' in output)
    const memoBytes = BigInt('data' in (asked ?? {}) ? ((asked as { data: string }).data.length / 2) : 0)
    const rate = BigInt(r.btc.world.rate ?? 0)
    expect(accepted <= offered).toBe(true)
    // A Taproot output is 12 virtual bytes larger than the vault's native segwit one, and the memo's data output is a byte for each byte of memo under the largest, and one more for the longer push that 80 bytes need.
    expect(offered - accepted).toBe((12n + 1n + 80n - memoBytes) * rate)
  })

  it('is priced at the rate of the wallet or of THORChain, whichever is higher, which is the rate the build is asked for', async () => {
    const r = thorRig()
    r.btc.world.rate = 2
    r.btc.world.feeSats = 20_000n
    r.node.vaults = r.node.vaults.map((entry) => entry.chain === 'BTC' ? { ...entry, gasRate: 20n } : entry)
    const confirmed = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, ETH_DESTINATION)
    expect(confirmed.leg.network).toEqual({ kind: 'bitcoin', rate: 20, dataBytes: 80 })
    await r.executor().start(confirmed, r.signal)
    expect(r.chain.rates).toEqual([20])
  })
})
