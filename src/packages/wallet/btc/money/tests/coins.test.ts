import { describe, expect, it } from 'vitest'
import { MAX_OWN_INDEXES } from '../../../../../wallet/address-groups.js'
import { MAX_PROOF_READS } from '../../../../../wallet/btc/btc-build.js'
import { READ_WIDTH, spendable, utxosOf } from '../coins.js'
import type { OwnCoin } from '../coins.js'
import type { Utxo } from '../node.js'

type Net = (fn: string, args: readonly unknown[]) => Promise<unknown>
const confirmedCoinsOf = async (addresses: readonly string[], net: Net): Promise<OwnCoin[]> => spendable(await utxosOf({ utxos: async (address) => await net('getUTXOs', [address]) as readonly Utxo[] }, addresses))

const txidOf = (n: number): string => n.toString(16).padStart(64, '0')
const MAIN = 'bc1qmain'
const CHANGE = 'bc1qchange'
const refunds = (count: number): string[] => Array.from({ length: count }, (_, at) => `bc1qrefund${String(at)}`)

/** A node holding one confirmed coin per address of `held`, each funded by a transaction of its own. */
function node (held: ReadonlyMap<string, number>, behaviour: (address: string) => void = () => {}) {
  const asked: string[] = []
  let open = 0
  let widest = 0
  const net = async (_fn: string, args: readonly unknown[]): Promise<unknown> => {
    const address = String(args[0])
    asked.push(address)
    open += 1
    widest = Math.max(widest, open)
    try {
      await new Promise<void>((resolve) => { setTimeout(resolve, 1) })
      behaviour(address)
      const sats = held.get(address)
      return sats === undefined ? [] : [{ txid: txidOf(asked.indexOf(address) + 1), index: 0, sats, height: 1 }]
    } finally {
      open -= 1
    }
  }
  return { net, asked, widest: () => widest }
}

describe('the confirmed coins a payment can spend', () => {
  it('are those of the paying address, its change address and each refund address, a coin still in the pool left out', async () => {
    const found = node(new Map([[MAIN, 40_000], [CHANGE, 7_000], ['bc1qrefund1', 900_000]]))
    const coins = await confirmedCoinsOf([MAIN, CHANGE, ...refunds(3)], found.net)
    expect(coins.map((coin) => [coin.address, coin.sats]).sort()).toEqual([[MAIN, 40_000], [CHANGE, 7_000], ['bc1qrefund1', 900_000]].sort())
    const pooled = await confirmedCoinsOf([MAIN], async () => [{ txid: txidOf(1), index: 0, sats: 5, height: null }])
    expect(pooled).toEqual([])
  })

  it('read the paying address first, and the change address with the refund addresses after it', async () => {
    const found = node(new Map())
    await confirmedCoinsOf([MAIN, CHANGE, ...refunds(5)], found.net)
    expect(found.asked[0]).toBe(MAIN)
    expect(found.asked).toHaveLength(7)
  })

  it('are at most the largest coins of as many funding transactions as one build proves, so the planner never counts what the executor cannot build', async () => {
    const held = new Map(refunds(30).map((address, at) => [address, 1_000 + at] as const))
    const coins = await confirmedCoinsOf([MAIN, CHANGE, ...refunds(30)], node(held).net)
    expect(coins).toHaveLength(MAX_PROOF_READS)
    expect(Math.min(...coins.map((coin) => coin.sats))).toBe(1_005)
    expect(new Set(coins.map((coin) => coin.txid)).size).toBe(MAX_PROOF_READS)
  })

  it('read a refund address that cannot be read as holding nothing, and go on with the others', async () => {
    const held = new Map([[MAIN, 40_000], ['bc1qrefund0', 100], ['bc1qrefund1', 200], ['bc1qrefund2', 300], ['bc1qrefund3', 400]])
    const found = node(held, (address) => { if (address === 'bc1qrefund1') throw Object.assign(new Error('limit'), { code: 'limit' }) })
    const coins = await confirmedCoinsOf([MAIN, CHANGE, ...refunds(4)], found.net)
    expect(coins.map((coin) => coin.sats).sort((a, b) => a - b)).toEqual([100, 300, 400, 40_000])
    expect(found.asked).toHaveLength(6)
  })

  it('fail when the paying address or its change address cannot be read, which is no holding and never zero', async () => {
    const down = (broken: string) => node(new Map([[MAIN, 1]]), (address) => { if (address === broken) throw new Error('no node') })
    await expect(confirmedCoinsOf([MAIN, CHANGE, ...refunds(2)], down(MAIN).net)).rejects.toThrow('no node')
    await expect(confirmedCoinsOf([MAIN, CHANGE, ...refunds(2)], down(CHANGE).net)).rejects.toThrow('no node')
  })

  it('are read at most READ_WIDTH at a time, each address once', async () => {
    const found = node(new Map())
    await confirmedCoinsOf([MAIN, CHANGE, MAIN, ...refunds(MAX_OWN_INDEXES), CHANGE], found.net)
    expect(found.asked).toHaveLength(MAX_OWN_INDEXES + 2)
    expect(found.widest()).toBeLessThanOrEqual(READ_WIDTH)
    expect(found.widest()).toBeGreaterThan(1)
  })
})
