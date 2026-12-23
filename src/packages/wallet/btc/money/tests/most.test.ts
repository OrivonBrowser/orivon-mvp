// The most a payment can carry, held to what `build` makes: `cost` answers it for the planner before there is a payment, and the two are asked here over the same coins. One satoshi under it builds
// and one over does not, for the shapes a payment has; a payee that is not said is priced as the largest there is.
import { describe, expect, it } from 'vitest'
import { SCHNORR_SCHEME } from '../../../../../wallet/keys/secp256k1.js'
import { BIP84, BIP86, funding, ownAddress, ownScript, publicKeyAt } from '../../../../../wallet/btc/tests/psbt-fixtures.js'
import { coin, FROM, keys, money, PAIR, PAYEE, world } from './rig.js'
import type { Coin, World } from './rig.js'

const TAPROOT_PAYEE = ownAddress(BIP86(7), 'p2tr')
const TAPROOT = { from: { path: BIP86(0), scheme: SCHNORR_SCHEME, address: ownAddress(BIP86(0), 'p2tr') }, keys: [BIP86(0), BIP86(0, 1)].map((path) => ({ scheme: SCHNORR_SCHEME, path, publicKey: publicKeyAt(path) })) }
const SEGWIT = { from: FROM, keys: [...PAIR, ...keys(BIP84(1), BIP84(2))] }

const tapCoin = (sats: number, salt: number): Coin => {
  const made = funding([{ script: ownScript(BIP86(0), 'p2tr'), amount: BigInt(sats) }], salt)
  return { txid: made.txid, index: 0, sats, address: TAPROOT.from.address, raw: made.raw, height: 800_000 }
}

type Wallet = typeof SEGWIT
const sourcesOf = (w: World, wallet: Wallet): { path: string, address: string }[] => [...new Set([wallet.from.address, ...w.coins.map((each) => each.address)])].map((address) => ({ path: wallet.from.path, address }))
const mostOf = async (w: World, move: object, wallet: Wallet = SEGWIT, later?: object): Promise<any> => await money(w)['cost']?.('BTC_0_1', [move], sourcesOf(w, wallet), ...(later === undefined ? [] : [later]))
const builds = async (w: World, move: object, amount: number, wallet: Wallet = SEGWIT): Promise<boolean> =>
  (await money(w)['build']?.('BTC_0_1', { ...move, amount: String(amount) }, wallet.from, null, [], wallet.keys)).ok

const transfer = (to: string): object => ({ kind: 'transfer', asset: 'BTC', to, amount: '1' })
const small = (count: number, sats: number): Coin[] => Array.from({ length: count }, (_, at) => coin(sats + at, at % 3))

describe('the most a payment can carry is what a build of it makes', () => {
  it.each<[string, () => Coin[], object, Wallet]>([
    ['one coin', () => [coin(60_000)], transfer(PAYEE), SEGWIT],
    ['coins at every address of the person\'s', () => [coin(20_000), coin(9_000, 0, 1), coin(31_000, 1), coin(4_000, 2)], transfer(PAYEE), SEGWIT],
    ['more coins than one build proves', () => small(32, 5_000), transfer(PAYEE), SEGWIT],
    ['coins that cost more to spend than they are worth', () => [coin(30_000), coin(600), coin(680), coin(681), coin(300, 1)], transfer(PAYEE), SEGWIT],
    ['a Taproot payee', () => [coin(40_000), coin(12_000)], transfer(TAPROOT_PAYEE), SEGWIT],
    ['a deposit with a memo at the rate it asks', () => [coin(80_000), coin(15_000)], { kind: 'deposit', to: PAYEE, amount: '1', memo: '=:ETH.ETH:0x9858EfFD232B4033E47d90003D41EC34EcaEda94:0/1/0', feeRate: '25' }, SEGWIT],
    ['a memo of the longest a data output takes', () => [coin(80_000)], { kind: 'deposit', to: PAYEE, amount: '1', memo: 'm'.repeat(80) }, SEGWIT],
    ['a wallet of Taproot addresses', () => [tapCoin(25_000, 901), tapCoin(14_000, 902)], transfer(PAYEE), TAPROOT]
  ])('%s', async (_name, coins, move, wallet) => {
    const w = world(coins())
    const cost = await mostOf(w, move, wallet)
    expect(cost.ok).toBe(true)
    const most = Number(cost.most)
    expect(most).toBeGreaterThan(1_000)
    expect(await builds(w, move, most - 1, wallet)).toBe(true)
    expect(await builds(w, move, most, wallet)).toBe(true)
    expect(await builds(w, move, most + 1, wallet)).toBe(false)
  })

  it('is never above what builds at a rate that is not whole, which is priced rounded up as the fee is', async () => {
    for (const rate of [1.5, 10.2, 33.3]) {
      const w = world([coin(50_000), coin(7_000)])
      w.fast = rate
      const { most } = await mostOf(w, transfer(PAYEE))
      expect(await builds(w, transfer(PAYEE), Number(most))).toBe(true)
      w.fast = Math.ceil(rate)
      expect((await mostOf(w, transfer(PAYEE))).most).toBe(most)
    }
  })

  it('is nothing when no coin is confirmed, when the coins do not pay for their own spend, and when what is left is under the dust of the payee', async () => {
    expect((await mostOf(world(), transfer(PAYEE))).most).toBe('0')
    expect((await mostOf(world([coin(50_000, 0, 0, null)]), transfer(PAYEE))).most).toBe('0')
    expect((await mostOf(world([coin(600), coin(680)]), transfer(PAYEE))).most).toBe('0')
    // 11 virtual bytes of frame, 31 of the payee and 68 of the input at 10 satoshis each: 293 are left, a satoshi under the dust of a native segwit output.
    const under = world([coin(1_100 + 293)])
    expect((await mostOf(under, transfer(PAYEE))).most).toBe('0')
    expect(await builds(under, transfer(PAYEE), 293)).toBe(false)
    expect((await mostOf(world([coin(1_100 + 294)]), transfer(PAYEE))).most).toBe('294')
  })

  it('prices a payee that is not said as the largest there is', async () => {
    const w = world([coin(60_000)])
    const { most } = await mostOf(w, { kind: 'transfer', asset: 'BTC', amount: '1' })
    expect(most).toBe((await mostOf(w, transfer(TAPROOT_PAYEE))).most)
    expect(Number(most)).toBeLessThan(Number((await mostOf(w, transfer(PAYEE))).most))
  })
})

describe('the most a payment made after others can carry', () => {
  it('counts what is on its way beside the coins held, at the rate of a dearer moment, and builds once it has come', async () => {
    const w = world([coin(9_000)])
    const { most } = await mostOf(w, transfer(PAYEE), SEGWIT, { arriving: '50000', margin: 50 })
    // Two inputs of 68 virtual bytes, the frame and the payee, at 15 satoshis: the 10 read and half as much again.
    expect(Number(most)).toBe(59_000 - (11 + 31 + 2 * 68) * 15)
    w.coins.push(coin(50_000))
    w.fast = 15
    expect(await builds(w, transfer(PAYEE), Number(most))).toBe(true)
    expect(await builds(w, transfer(PAYEE), Number(most) + 1)).toBe(false)
  })

  it('rounds the margin up over the rate rounded up, and asks the bound of the rate as read', async () => {
    const w = world([coin(90_000)])
    w.fast = 10.2
    expect((await mostOf(w, transfer(PAYEE), SEGWIT, { margin: 50 })).most).toBe(String(90_000 - (11 + 31 + 68) * 17))
    w.fast = 500
    expect((await mostOf(w, transfer(PAYEE), SEGWIT, { margin: 50 })).ok).toBe(true)
    w.fast = 501
    expect(await mostOf(w, transfer(PAYEE), SEGWIT, { margin: 50 })).toMatchObject({ ok: false, reason: 'fee-too-high' })
  })
})

describe('what cost does not answer the most of', () => {
  it('is a question that names no source, which reads no coin', async () => {
    const w = world([coin(60_000)])
    w.broken.add(FROM.address)
    expect(await money(w)['cost']?.('BTC_0_1', [transfer(PAYEE)])).toEqual({ ok: true, fee: '2000', reserve: '2000' })
    await expect(mostOf(w, transfer(PAYEE))).rejects.toThrow('unreachable')
  })

  it('is a set of sources no build spends together, a payee of another network, a memo that does not fit and an argument it cannot read', async () => {
    const w = world([coin(60_000)])
    const ask = async (move: object, sources: unknown, later?: unknown): Promise<any> => await money(w)['cost']?.('BTC_0_1', [move], sources, ...(later === undefined ? [] : [later]))
    const from = [{ path: FROM.path, address: FROM.address }]
    expect((await ask(transfer(PAYEE), [...from, { path: 'm', address: TAPROOT.from.address }])).ok).toBe(false)
    expect((await ask(transfer(ownAddress(BIP84(7), 'p2wpkh', 'testnet')), from)).ok).toBe(false)
    expect((await ask({ kind: 'deposit', to: PAYEE, amount: '1', memo: 'm'.repeat(81) }, from)).ok).toBe(false)
    for (const later of [{ arriving: '-1' }, { arriving: 5 }, { margin: 1.5 }, { margin: 1_001 }, 'soon']) expect((await ask(transfer(PAYEE), from, later)).ok).toBe(false)
    expect((await ask(transfer(PAYEE), [{ path: 'm' }])).ok).toBe(false)
  })

  it('adds the memo to the fee that is shown, at the rate of the deposit', async () => {
    const { fee } = await mostOf(world([coin(60_000)]), { kind: 'deposit', to: PAYEE, amount: '1', memo: 'x'.repeat(76), feeRate: '20' })
    // 200 virtual bytes a payment is allowed, and an output of 8 for the value, 1 for the length, 3 for the opcode and the push, and the memo.
    expect(fee).toBe(String((200 + 12 + 76) * 20))
  })
})
