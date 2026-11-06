import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { BTC_DESTINATION, ETH_DESTINATION } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { MAX_BTC_FEE_RATE, MAX_ETH_FEE_PER_GAS } from '../../../../payments/fees.js'
import { FEE_NOT_COVERED_WORDS, FEE_TOO_HIGH_WORDS, FEE_UNREADABLE_WORDS, FeeNotCovered, FeeOutOfBounds, INPUT_SHORT_WORDS } from '../executor.js'
import { channelRig } from './channel-rig.js'
import { ask, BTC_PAYEE, ETH_ADDRESS, FEES, PAYEE, rig } from './rig.js'
import { thorRig } from './thorchain-rig.js'
import { swapRig } from './uniswap-rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const DAI = ethereumAsset('mainnet', 'DAI')
const SATS = 50_000n
const WEI = 10n ** 17n
const PLENTY = 10n ** 30n

/** What the world looks like when an executor is asked to start a leg that was confirmed under other conditions. */
interface Turn {
  readonly fees?: typeof FEES | null
  readonly rate?: number | null
  readonly coin?: bigint
  readonly token?: bigint
  /** The asset the leg pays: Ether, or a token. */
  readonly input?: 'coin' | 'token'
}
type Run = (turn: Turn) => Promise<{ error: unknown, signs: number }>

/** What an executor throws before any transaction of its leg. */
const thrown = async (promise: Promise<unknown>): Promise<unknown> => await promise.then(() => undefined, (caught: unknown) => caught)

const turned = (world: { fees: typeof FEES | null, coin: bigint, token: bigint }, turn: Turn): void => {
  if (turn.fees !== undefined) world.fees = turn.fees
  if (turn.coin !== undefined) world.coin = turn.coin
  world.token = turn.token ?? PLENTY
}

const viaTransfer: Run = async (turn) => {
  const r = rig()
  const leg = await r.confirm(turn.input === 'token' ? ask(USDC, 25_000_000n) : ask(ETH, 10n ** 16n), PAYEE)
  turned(r.eth.world, turn)
  return { error: await thrown(r.executor().start(leg, r.signal)), signs: r.eth.world.signs }
}

const viaSwap: Run = async (turn) => {
  const r = swapRig()
  const leg = await r.confirm({ from: turn.input === 'token' ? DAI : ETH, to: USDC, amount: 1_500_000_000n }, PAYEE)
  turned(r.eth.world, turn)
  return { error: await thrown(r.executor().start(leg, r.signal)), signs: r.eth.world.signs }
}

const viaThorchainEthereum: Run = async (turn) => {
  const r = thorRig()
  const leg = await r.confirm({ from: turn.input === 'token' ? USDC : ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
  turned(r.eth.world, turn)
  return { error: await thrown(r.executor().start(leg, r.signal)), signs: r.eth.world.signs }
}

const viaChannel: Run = async (turn) => {
  const r = channelRig()
  r.world.from = turn.input === 'token' ? 'DAI' : 'ETH'
  const leg = await r.confirm(ETH_ADDRESS)
  turned(r.eth.world, turn)
  return { error: await thrown(r.executor().start(leg, r.signal)), signs: r.eth.world.signs }
}

const viaBitcoin: Run = async (turn) => {
  const r = rig()
  const leg = await r.confirm(ask(BITCOIN_ASSET, 20_000n), BTC_PAYEE)
  if (turn.rate !== undefined) r.btc.world.rate = turn.rate
  return { error: await thrown(r.executor().start(leg, r.signal)), signs: r.btc.world.signs }
}

const viaThorchainBitcoin: Run = async (turn) => {
  const r = thorRig()
  const leg = await r.confirm({ from: BITCOIN_ASSET, to: ETH, amount: WEI }, ETH_DESTINATION)
  if (turn.rate !== undefined) r.btc.world.rate = turn.rate
  return { error: await thrown(r.executor().start(leg, r.signal)), signs: r.btc.world.signs }
}

const ETHEREUM: ReadonlyArray<{ name: string, run: Run }> = [
  { name: 'a transfer on Ethereum', run: viaTransfer },
  { name: 'a swap on Uniswap', run: viaSwap },
  { name: 'a deposit to THORChain from Ethereum', run: viaThorchainEthereum },
  { name: 'a leg of an installed facilitator', run: viaChannel }
]
const BITCOIN: ReadonlyArray<{ name: string, run: Run }> = [
  { name: 'a transfer on Bitcoin', run: viaBitcoin },
  { name: 'a deposit to THORChain from Bitcoin', run: viaThorchainBitcoin }
]

describe('the network fee an executor cannot read, or finds above what Orivon pays', () => {
  it.each(ETHEREUM)('stops $name when the fee cannot be read, with a refusal that says so, and signs nothing', async ({ run }) => {
    const { error, signs } = await run({ fees: null })
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(error).toMatchObject({ kind: 'refused', problem: 'unreadable', reason: FEE_UNREADABLE_WORDS })
    expect(error).not.toBeInstanceOf(FeeNotCovered)
    expect(signs).toBe(0)
  })

  it.each(ETHEREUM)('stops $name when the fee is above the bound, with a refusal that says so, and signs nothing', async ({ run }) => {
    const { error, signs } = await run({ fees: { ...FEES, maxFeePerGas: MAX_ETH_FEE_PER_GAS + 1n } })
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(error).toMatchObject({ kind: 'refused', problem: 'too-high', reason: FEE_TOO_HIGH_WORDS })
    expect(signs).toBe(0)
  })

  it.each(ETHEREUM)('does not stop $name at a fee exactly at the bound', async ({ run }) => {
    const { error } = await run({ fees: { ...FEES, maxFeePerGas: MAX_ETH_FEE_PER_GAS } })
    expect(error).not.toBeInstanceOf(FeeOutOfBounds)
  })

  it.each(BITCOIN)('stops $name when the fee rate cannot be read, with a refusal that says so, and signs nothing', async ({ run }) => {
    const { error, signs } = await run({ rate: null })
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(error).toMatchObject({ kind: 'refused', problem: 'unreadable', reason: FEE_UNREADABLE_WORDS })
    expect(signs).toBe(0)
  })

  it.each(BITCOIN)('stops $name when the fee rate is above the bound, with a refusal that says so, and signs nothing', async ({ run }) => {
    const { error, signs } = await run({ rate: MAX_BTC_FEE_RATE + 1 })
    expect(error).toBeInstanceOf(FeeOutOfBounds)
    expect(error).toMatchObject({ kind: 'refused', problem: 'too-high', reason: FEE_TOO_HIGH_WORDS })
    expect(signs).toBe(0)
  })
})

describe('what the paying address lacks when it falls short of a leg that pays a token', () => {
  it.each(ETHEREUM)('names the coin of the fee for $name, when the token is held and the Ether is not', async ({ run }) => {
    const { error, signs } = await run({ input: 'token', coin: 0n, token: PLENTY })
    expect(error).toBeInstanceOf(FeeNotCovered)
    expect(error).toMatchObject({ short: 'fee', reason: FEE_NOT_COVERED_WORDS })
    expect(signs).toBe(0)
  })

  it.each(ETHEREUM)('names the token for $name, when the Ether is held and the token is not', async ({ run }) => {
    const { error, signs } = await run({ input: 'token', coin: 10n ** 18n, token: 0n })
    expect(error).toBeInstanceOf(FeeNotCovered)
    expect(error).toMatchObject({ short: 'input', reason: INPUT_SHORT_WORDS })
    expect(signs).toBe(0)
  })
})
