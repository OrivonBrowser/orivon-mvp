// A Bitcoin holding as the planner is told it, and what the wallet package's Crypto answers of it (`most`): the real question of the browser (`mostOf`), through its own reading of the answer and the
// package's money functions, over a node that lists the coins of the holding. No host and no node are real.
import type { IntegrationCallContext } from '../../../../../contracts/index.js'
import { mostOf } from '../../../../../main/payments/holdings.js'
import { createCryptoMoney } from '../../../../../main/wallet/crypto-money.js'
import type { CryptoMoney } from '../../../../../main/wallet/crypto-money.js'
import { BITCOIN_ASSET } from '../../../../../payments/assets.js'
import type { Holding, NetworkCost, Reach } from '../../../../../payments/types.js'
import { BTC_REQUIRES } from '../../../../../wallet/btc/btc-code.js'
import { BIP84, BIP86, ownAddress } from '../../../../../wallet/btc/tests/psbt-fixtures.js'
import { createBtcMoney } from '../index.js'

const ADDRESS = { p2wpkh: ownAddress(BIP84(0), 'p2wpkh'), p2tr: ownAddress(BIP86(0), 'p2tr') }

/** The money of the package's Crypto as the browser holds it, every read of the chain answered by `read`. */
export function btcMoneyOver (read: (fn: string, args: readonly unknown[]) => Promise<unknown>): CryptoMoney {
  const node = new Proxy({}, { get: (_target, fn) => fn === 'then' ? undefined : async (...args: unknown[]) => await read(String(fn), args) })
  const context = { use: async () => await Promise.resolve(node) } as unknown as IntegrationCallContext
  const rules = createBtcMoney() as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  return createCryptoMoney({
    code: BITCOIN_ASSET.code, by: { id: 'test', name: 'Orivon Bitcoin' }, requires: BTC_REQUIRES, strike: (reason) => { throw new Error(reason) },
    call: async (fn, args) => await rules[fn]?.(context, ...args)
  })
}

/** A holding of coins of `sats`, all at one address of `kind`. The path stands for the coins, so that one node answers for every holding. */
export const heldCoins = (sats: readonly number[], kind: 'p2wpkh' | 'p2tr' = 'p2wpkh'): Holding =>
  ({ asset: BITCOIN_ASSET, balance: BigInt(sats.reduce((sum, one) => sum + one, 0)), sources: [{ path: JSON.stringify(sats), address: ADDRESS[kind] }] })

/** What `composeRoutes` asks of the coin of such a holding, while the node's own rate is `fast`. */
export const mostHeldAt = (fast: number) => async (asked: Reach): Promise<bigint | undefined> => {
  const sats = JSON.parse(asked.sources[0]?.path ?? '[]') as number[]
  const coins = sats.map((value, at) => ({ txid: String(at + 1).padStart(64, '0'), index: 0, sats: value, height: 1 }))
  return await mostOf(btcMoneyOver(async (fn) => await Promise.resolve(fn === 'estimateFees' ? { fast } : coins)), asked)
}

/** The same while the node's own rate is low, so that a payment is priced at the rate its facilitator asks. */
export const mostHeld = mostHeldAt(1)

/** What a leg states of its network fee when its facilitator asks `feeRate` for it, a whole satoshi per virtual byte, of the 200 a payment is allowed for. */
export const coinsAt = (feeRate: number): NetworkCost => ({ kind: 'coins', amount: BigInt(feeRate) * 200n, feeRate })
