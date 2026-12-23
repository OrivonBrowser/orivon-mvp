// The browser's client of the money of an installed Crypto, over the wallet package's own Cryptos on fake networks: every call and answer is held to the shape `CRYPTO_RULES_0_2` declares,
// hostile answers are struck, silence says nothing of the money, and what is proven is what the router saw.
import { describe, expect, it } from 'vitest'
import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { BIP84, publicKeyAt } from '../../../../test/support/bitcoin-test-wallet.js'
import { CRYPTO_REQUIRES } from '../builtins.js'
import type { CryptoRequires } from '../../../wallet/crypto.js'
import { coin, FROM as BTC_FROM, outpoint, PAYEE as BTC_PAYEE, world, money as btcMoneyOver } from '../../../packages/wallet/btc/money/tests/rig.js'
import { chain, FROM as ETH_FROM, moneyOver, PAYEE as ETH_PAYEE } from '../../../packages/wallet/eth/money/tests/support.js'
import { checkArgs, checkResult } from '../../../standards/call-shape.js'
import type { FunctionSpec, StandardModule } from '../../../standards/module-format.js'
import rulesModule from '../../../standards/official/crypto-rules-0-2.json'
import { createCryptoClient } from '../crypto-client.js'
import { createCryptoMoney } from '../crypto-money.js'
import type { CryptoMoney, MoneyCall, NodeRead } from '../crypto-money.js'

const REQUIRES = (code: string): CryptoRequires => CRYPTO_REQUIRES[code] as CryptoRequires

const functions = (rulesModule as unknown as StandardModule).functions as Record<string, FunctionSpec>

/** A call of the host with its arguments and answer held to the standard, as the channel holds them. */
function shaped (run: (fn: string, args: readonly unknown[]) => Promise<unknown>, reads: readonly NodeRead[] = []): MoneyCall {
  return async (fn, args, seen) => {
    const spec = functions[fn] as FunctionSpec
    expect(checkArgs(spec, args)).toMatchObject({ ok: true })
    const reply = await run(fn, args)
    expect(checkResult(spec, reply)).toMatchObject({ ok: true })
    for (const read of reads) seen?.({ ...read, depth: 2 })
    return reply
  }
}

function client (code: string, call: MoneyCall, strikes: string[] = []): CryptoMoney {
  return createCryptoMoney({ code, by: { id: 'c', name: 'Crypto' }, requires: code === 'BTC_0_1' ? REQUIRES('BTC_0_1') : REQUIRES('ETH_0_1'), call, strike: (reason) => { strikes.push(reason) } })
}

const bitcoin = (w: ReturnType<typeof world>): CryptoMoney => {
  const rules = btcMoneyOver(w)
  return client('BTC_0_1', shaped(async (fn, args) => await (rules[fn] as (...given: unknown[]) => Promise<unknown>)(...args)))
}
const RECEIVE = Array.from({ length: 100 }, (_, index) => ({ scheme: 'secp256k1-ecdsa', path: BIP84(index) }))
const accountKey = async (ask: { path: string }): Promise<Uint8Array> => publicKeyAt(ask.path)
const context = { place: null, spent: [] as string[], receive: RECEIVE, key: accountKey }
const pay = (amount: number) => ({ kind: 'transfer' as const, asset: 'BTC', to: BTC_PAYEE, amount: String(amount) })

describe('what a payment can carry, and the keys it is built from, through the client', () => {
  const sources = [{ path: BTC_FROM.path, address: BTC_FROM.address }]

  it('is the Crypto\'s own number in the shape of the standard, now and for a later payment, and is not asked without a source', async () => {
    const money = bitcoin(world([coin(100_000)]))
    const deposit = { kind: 'deposit' as const, amount: '1', feeRate: '10' }
    const most = async (from?: typeof sources, later?: { arriving: bigint, margin: number }) => { const cost = await money.cost([deposit], from, later); return cost.ok && cost.value.ok ? cost.value.most : 'refused' }
    // 11 virtual bytes of frame, 43 of the largest payee, 68 for each input.
    expect(await most(sources)).toBe(100_000n - (11n + 43n + 68n) * 10n)
    expect(await most(sources, { arriving: 40_000n, margin: 50 })).toBe(140_000n - (11n + 43n + 2n * 68n) * 15n)
    expect(await most()).toBeUndefined()
  })

  it('counts a most that is no number, or one nobody asked for, against the Crypto', async () => {
    const strikes: string[] = []
    const saying = (most: unknown) => client('BTC_0_1', async () => await Promise.resolve({ ok: true, fee: '1', reserve: '1', most }), strikes)
    expect(await saying('-1').cost([pay(1)], sources)).toEqual({ ok: false, reason: 'failed' })
    expect(await saying(5).cost([pay(1)], sources)).toEqual({ ok: false, reason: 'failed' })
    expect(await saying('5').cost([pay(1)])).toEqual({ ok: false, reason: 'failed' })
    expect(strikes).toHaveLength(3)
  })

  it('names the keys the Crypto asks for before it reads a node, holds them to the lists of the code, and none for a Crypto that asks for none', async () => {
    const w = world()
    w.broken.add(BTC_FROM.address)
    expect(await bitcoin(w).payingKeys('BTC', BTC_FROM)).toEqual({ ok: true, value: [{ scheme: 'secp256k1-ecdsa', path: BIP84(0) }, { scheme: 'secp256k1-ecdsa', path: BIP84(0, 1) }] })
    const strikes: string[] = []
    const answering = (reply: unknown) => client('BTC_0_1', async () => await Promise.resolve(reply), strikes)
    expect(await answering({ ok: true, kind: 'keys', keys: [{ scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0" }] }).payingKeys('BTC', BTC_FROM)).toEqual({ ok: false, reason: 'failed' })
    expect(strikes).toHaveLength(1)
    expect(await answering({ ok: false, reason: 'fee-short' }).payingKeys('BTC', BTC_FROM)).toEqual({ ok: true, value: [] })
  })
})

describe('a Bitcoin payment built through the client', () => {
  it('spends a coin at the receive address of index 90, whose key the browser hands unasked with the ones the Crypto asks for', async () => {
    const far = coin(500_000, 90)
    const built = await bitcoin(world([coin(20_000), far])).build(pay(200_000), BTC_FROM, context)
    expect(built).toMatchObject({ ok: true, value: { ok: true, operation: { name: 'signTransaction' } } })
    if (!built.ok || !built.value.ok) return
    const tx = Transaction.fromPSBT(built.value.operation.args[0] as Uint8Array, { allowUnknownOutputs: true })
    const spent = Array.from({ length: tx.inputsLength }, (_, at) => hex.encode(tx.getInput(at).txid ?? new Uint8Array()))
    expect(spent).toContain(far.txid)
  })

  it('keeps a refusal in the Crypto\'s words, with why, and takes a reason the standard does not name as none', async () => {
    const built = await bitcoin(world([coin(1_000)])).build(pay(500_000), BTC_FROM, context)
    expect(built).toEqual({ ok: true, value: { ok: false, reason: 'fee-short', words: expect.stringContaining('does not hold enough') as string } })
    const saying = (reason: unknown) => createCryptoMoney({ code: 'BTC_0_1', by: { id: 'x', name: 'X' }, requires: REQUIRES('BTC_0_1'), call: async () => ({ ok: false, reason }), strike: () => {} })
    expect(await saying('held').cost([pay(1)])).toEqual({ ok: true, value: { ok: false, reason: 'held' } })
    for (const odd of ['dead', 7, undefined]) expect(await saying(odd).build(pay(1), BTC_FROM, context)).toEqual({ ok: true, value: { ok: false, reason: 'other' } })
  })

  it('makes every unspent send of an earlier payment an input again', async () => {
    const held = coin(100_000)
    const built = await bitcoin(world([held, coin(300_000, 2)])).build(pay(50_000), BTC_FROM, { ...context, spent: [outpoint(held)] })
    expect(built).toMatchObject({ ok: true, value: { ok: true } })
  })

  it('refuses a key asked outside the key lists, and keys asked without end', async () => {
    const strikes: string[] = []
    const outside = client('BTC_0_1', async () => ({ ok: true, kind: 'keys', keys: [{ scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0' }] }), strikes)
    expect(await outside.build(pay(1), BTC_FROM, context)).toEqual({ ok: false, reason: 'failed' })
    let asks = 0
    const endless = client('BTC_0_1', async () => ({ ok: true, kind: 'keys', keys: [{ scheme: 'secp256k1-ecdsa', path: BIP84(asks++) }] }), strikes)
    expect(await endless.build(pay(1), BTC_FROM, { ...context, receive: [] })).toEqual({ ok: false, reason: 'failed' })
    expect(strikes).toHaveLength(2)
  })
})

describe('what Bitcoin addresses hold, what a payment costs and what became of it', () => {
  const source = { path: BTC_FROM.path, address: BTC_FROM.address }

  it('answers the holdings in base units, never proven, and throws no smaller sum for a source it cannot read', async () => {
    const w = world([coin(70_000), coin(30_000, 1)])
    const held = await bitcoin(w).holdings([source], ['BTC'])
    expect(held).toMatchObject({ ok: true, value: { holdings: [{ asset: 'BTC', units: 70_000n, spendable: 70_000n, proven: false }] } })
  })

  it('asks only whether a node shows a payment when told so, and strikes an answer that says more', async () => {
    const asked: unknown[] = []
    const strikes: string[] = []
    const money = client('BTC_0_1', async (_fn, args) => { asked.push(args[4]); return { state: 'replaced', proven: false, by: 'ab' } }, strikes)
    expect(await money.look('a', '00', null)).toMatchObject({ ok: true, value: { state: 'replaced' } })
    expect(await money.look('a', '00', null, true)).toEqual({ ok: false, reason: 'failed' })
    expect(asked).toEqual([null, true])
    expect(strikes).toHaveLength(1)
  })
})

describe('the money of the Ethereum Crypto', () => {
  const ethereum = (reads: readonly NodeRead[]): CryptoMoney => {
    const rules = moneyOver(chain())
    return client('ETH_0_1', shaped(async (fn, args) => await rules(fn, ...args), reads))
  }
  const proven: NodeRead = { code: 'ETH_NET_0_1', provider: 'n1', proof: true, proven: true }
  const source = [{ path: ETH_FROM.path, address: ETH_FROM.address }]

  it('says beside an unproven look that some of its reads were proven only when the router saw one, whatever the Crypto says', async () => {
    const of = async (reads: readonly NodeRead[], more: object = {}): Promise<unknown> => {
      const money = client('ETH_0_1', async (_fn, _args, told) => { for (const read of reads) told?.({ ...read, depth: 2 }); return { state: 'mined', proven: false, have: 70, need: 64, ...more } }, [])
      const seen = await money.look('0xab', '02', null)
      return seen.ok ? seen.value.partlyProven : seen.reason
    }
    expect(await of([proven, { ...proven, proven: false }])).toBe(true)
    expect(await of([{ ...proven, proven: false }])).toBeUndefined()
    expect(await of([{ ...proven, proof: false }])).toBeUndefined()
    expect(await of([])).toBeUndefined()
    expect(await of([], { partlyProven: true })).not.toBe(true)
  })

  it('labels a holding proven only when the router saw every proof-asked read proven', async () => {
    const of = async (reads: readonly NodeRead[]) => {
      const held = await ethereum(reads).holdings(source, ['ETH'])
      return held.ok ? held.value.holdings[0]?.proven : held.reason
    }
    expect(await of([proven, { ...proven, proof: false, proven: false }])).toBe(true)
    expect(await of([proven, { ...proven, proven: false }])).toBe(false)
    expect(await of([])).toBe(false)
  })

  it('answers who a typed address is, what a move costs, and the place of a transaction', async () => {
    const eth = ethereum([])
    expect(await eth.recipient('ETH', ETH_PAYEE)).toMatchObject({ ok: true, value: { ok: true, id: expect.stringContaining('caip10:eip155:1:') as string } })
    expect(await eth.recipient('ETH', 'name.eth')).toEqual({ ok: true, value: { ok: false } })
    const move = { kind: 'transfer' as const, asset: 'ETH', to: ETH_PAYEE, amount: '1' }
    expect(await eth.cost([move])).toMatchObject({ ok: true, value: { ok: true } })
    expect(await eth.place({ name: 'signTransaction', args: [{ to: ETH_PAYEE }] }, ETH_FROM)).toEqual({ ok: true, value: { key: 'eip155:1', next: 5 } })
    expect(await eth.build(move, ETH_FROM, { place: 5, spent: [], receive: [], key: async () => null })).toMatchObject({ ok: true, value: { ok: true, operation: { name: 'signTransaction' } } })
  })
})

describe('an answer of none that names a transaction', () => {
  it('is taken when it names the payment asked about, and is struck when it names another', async () => {
    const strikes: string[] = []
    const named = (by: string) => client('BTC_0_1', async () => ({ state: 'none', proven: false, by }), strikes)
    expect(await named('a').look('a', '00', null)).toMatchObject({ ok: true, value: { state: 'none', by: 'a' } })
    expect(strikes).toEqual([])
    expect(await named('b').look('a', '00', null)).toEqual({ ok: false, reason: 'failed' })
    expect(strikes).toHaveLength(1)
  })
})

describe('an answer that is not one', () => {
  const cases: readonly [string, (money: CryptoMoney) => Promise<unknown>, unknown][] = [
    ['recipient with no address', async (money) => await money.recipient('BTC', 'x'), { ok: true }],
    ['holdings of an asset not asked for', async (money) => await money.holdings([{ path: 'm', address: 'a' }], ['BTC']), [{ asset: 'ETH', units: '1', proven: false }]],
    ['holdings spendable above the balance', async (money) => await money.holdings([{ path: 'm', address: 'a' }], ['BTC']), [{ asset: 'BTC', units: '1', spendable: '2', proven: false }]],
    ['a negative amount', async (money) => await money.holdings([{ path: 'm', address: 'a' }], ['BTC']), [{ asset: 'BTC', units: '-1', proven: false }]],
    ['a cost with no fee', async (money) => await money.cost([pay(1)]), { ok: true }],
    ['a place whose next is no number of a line', async (money) => await money.place({ name: 'x', args: [] }, BTC_FROM), { key: 'a', next: -1 }],
    ['a built operation that is not one', async (money) => await money.build(pay(1), BTC_FROM, context), { ok: true, operation: 'nonsense' }],
    ['a state it has not', async (money) => await money.look('a', '00', null), { state: 'dead', proven: false }]
  ]

  it('is not struck for a line the Crypto could not count, which has no next', async () => {
    const strikes: string[] = []
    expect(await client('BTC_0_1', async () => ({ key: 'a' }), strikes).place({ name: 'x', args: [] }, BTC_FROM)).toEqual({ ok: true, value: { key: 'a' } })
    expect(strikes).toEqual([])
  })

  it.each(cases)('is struck: %s', async (_name, run, reply) => {
    const strikes: string[] = []
    expect(await run(client('BTC_0_1', async () => reply, strikes))).toEqual({ ok: false, reason: 'failed' })
    expect(strikes).toHaveLength(1)
  })

  it('is told apart from silence, which strikes nobody and reads as neither refused nor gone', async () => {
    const strikes: string[] = []
    const money = client('BTC_0_1', async () => await Promise.reject(new Error('timeout')), strikes)
    const gone = { ok: false, reason: 'unavailable' }
    expect(await money.recipient('BTC', 'x')).toEqual(gone)
    expect(await money.look('a', '00', null)).toEqual(gone)
    expect(await money.build(pay(1), BTC_FROM, { ...context, key: async () => null })).toEqual(gone)
    expect(strikes).toEqual([])
  })
})

describe('what `finish` hands on of a send', () => {
  const finish = async (reply: unknown, strikes: string[] = []) => await createCryptoClient({ code: 'BTC_0_1', by: { id: 'c', name: 'Crypto' }, requires: REQUIRES('BTC_0_1'), call: async () => reply, strike: (reason) => { strikes.push(reason) } })
    .finish({ name: 'signTransaction', args: [] }, undefined, new Uint8Array(), [])

  it('gives the name of the transaction and what it spends', async () => {
    expect(await finish({ ok: true, result: '1', sent: { id: 'ab', spends: ['ab:0'] } })).toEqual({ ok: true, result: 1, sent: { id: 'ab', spends: ['ab:0'] } })
    expect(await finish({ ok: true, result: '1' })).toEqual({ ok: true, result: 1 })
  })

  it('strikes a name that is not one', async () => {
    const strikes: string[] = []
    expect(await finish({ ok: true, result: '1', sent: { id: 'a b' } }, strikes)).toEqual({ ok: false, reason: 'failed' })
    expect(await finish({ ok: true, result: '1', sent: { id: 'ab', fee: '1' } }, strikes)).toEqual({ ok: false, reason: 'failed' })
    expect(strikes).toHaveLength(2)
  })
})
