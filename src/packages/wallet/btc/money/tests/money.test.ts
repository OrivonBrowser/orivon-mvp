// The money functions of the Bitcoin Crypto over a fake node: what is offered as a recipient, what is held, what a payment costs, which payment is built and which refused, and what became of one.
import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import type { PlainValue } from '../../../../../wallet/crypto.js'
import { decodeAddress } from '../../../../../wallet/btc/btc-address.js'
import { dataScriptOf } from '../../../../../wallet/btc/btc-build.js'
import { readSignedBitcoinTransaction } from '../../../../../wallet/btc/btc-signed.js'
import { readPsbt, viewInputsForFee, viewOutputs } from '../../../../../wallet/btc/psbt-inspect.js'
import { decodePlain } from '../../../../../wallet/plain-wire.js'
import { signBtcPayload } from '../../../../../wallet/sign-payloads/btc.js'
import { signer } from '../../../../../wallet/btc/tests/answer-fixtures.js'
import { BIP84, ownAddress, ownScript } from '../../../../../wallet/btc/tests/psbt-fixtures.js'
import { createBtcRules } from '../../provider.js'
import { HELD_SHORT_WORDS, NOT_COVERED_WORDS, UNLISTED_WORDS } from '../build.js'
import { CHANGE_ADDRESS, coin, FROM, keys, money, outpoint, PAIR, PAYEE, world } from './rig.js'
import type { World } from './rig.js'

const AMOUNT = 250_000
const transfer = (amount = AMOUNT, to = PAYEE) => ({ kind: 'transfer', asset: 'BTC', to, amount: String(amount) })
const build = async (w: World, move: unknown = transfer(), spent: string[] = [], given: unknown = PAIR): Promise<any> => await money(w)['build']!('BTC_0_1', move, FROM, null, spent, given)

/** The inputs, outputs and fee of the PSBT a build answered. */
function made (reply: any) {
  expect(reply).toMatchObject({ ok: true })
  const operation = decodePlain(reply.operation, 262_144) as { name: string, args: PlainValue[] }
  expect(operation.name).toBe('signTransaction')
  const psbt = operation.args[0] as Uint8Array
  const tx = readPsbt(psbt)!
  const views = viewInputsForFee(tx)
  const outputs = viewOutputs(tx)
  const fee = views.reduce((sum, view) => sum + view.amount!, 0n) - outputs.reduce((sum, output) => sum + output.amount, 0n)
  return { psbt, operation: reply.operation as string, inputs: views.map((view) => view.outpoint), outputs, fee }
}

const amounts = (reply: any): bigint[] => made(reply).outputs.map((output) => output.amount)

describe('the recipient of a payment', () => {
  const ask = async (text: string, asset = 'BTC'): Promise<any> => await money(world())['recipient']!('BTC_0_1', asset, text)

  it('is a mainnet address, written the one way, with the spaces around it taken off', async () => {
    expect(await ask(`  ${PAYEE.toUpperCase()} `)).toEqual({ ok: true, address: PAYEE })
  })

  it.each([
    ['an Ethereum address', '0x2222222222222222222222222222222222222222', /Ethereum address/],
    ['a test network address', ownAddress(BIP84(0), 'p2wpkh', 'testnet'), /test network/],
    ['a name', 'alice.eth', /not an address or a name/],
    ['a line break', `${PAYEE}\n`, /not an address or a name/],
    ['nothing', '', /not an address or a name/]
  ])('is refused when it is %s', async (_name, text, words) => {
    const reply = await ask(text)
    expect(reply.ok).toBe(false)
    expect(reply.words).toMatch(words)
    expect(reply.words.length).toBeLessThanOrEqual(160)
  })

  it('is not read for another asset', async () => {
    expect((await ask(PAYEE, 'ETH')).ok).toBe(false)
  })
})

describe('what is held', () => {
  const sources = [FROM.address, CHANGE_ADDRESS, ownAddress(BIP84(3), 'p2wpkh')].map((address) => ({ path: 'm', address }))
  const holdings = async (w: World, assets = ['BTC']): Promise<any> => await money(w)['holdings']!('BTC_0_1', sources, assets)

  it('is every coin of the addresses, and as spendable the confirmed ones, with the price of one and nothing proven', async () => {
    const w = world([coin(100_000), coin(20_000, 0, 1), coin(5_000, 3, 0, null)])
    expect(await holdings(w)).toEqual([{ asset: 'BTC', units: '125000', spendable: '120000', usd: '65000.5', proven: false }])
  })

  it('is given without a dollar figure when no price can be read', async () => {
    const w = world([coin(100_000)])
    w.price = { price: 'a lot' }
    expect((await holdings(w))[0]).not.toHaveProperty('usd')
  })

  it('is no holding, never zero, when the paying address or its change address cannot be read; another address that cannot be read holds nothing', async () => {
    for (const address of [FROM.address, CHANGE_ADDRESS]) {
      const w = world([coin(100_000)])
      w.broken.add(address)
      expect(await holdings(w)).toEqual([])
    }
    const w = world([coin(100_000), coin(9_000, 3)])
    w.broken.add(ownAddress(BIP84(3), 'p2wpkh'))
    expect((await holdings(w))[0]).toMatchObject({ units: '100000', spendable: '100000' })
  })

  it('is nothing for an asset not asked for', async () => {
    expect(await holdings(world([coin(1_000)]), ['ETH'])).toEqual([])
  })
})

describe('what a payment costs before it is built', () => {
  const cost = async (w: World, moves: unknown[]): Promise<any> => await money(w)['cost']!('BTC_0_1', moves, FROM)

  it('is 200 virtual bytes at the rate rounded up, for each move', async () => {
    const w = world()
    w.fast = 10.2
    expect(await cost(w, [transfer()])).toEqual({ ok: true, fee: '2200', reserve: '2200' })
    expect((await cost(w, [transfer(), { kind: 'deposit', to: PAYEE, amount: '1000', feeRate: '20' }])).fee).toBe('6200')
  })

  it.each([[501, /above what Orivon pays/], [null, /could not be read/], [0, /could not be read/]])('is refused at a rate of %s', async (rate, words) => {
    const w = world()
    w.fast = rate
    expect((await cost(w, [transfer()])).words).toMatch(words)
  })

  it('is refused for a deposit that asks a rate above the bound, and for a move Bitcoin does not make', async () => {
    expect((await cost(world(), [{ kind: 'deposit', to: PAYEE, amount: '1000', feeRate: '501' }])).words).toMatch(/facilitator/)
    expect((await cost(world(), [{ kind: 'call', to: PAYEE, data: '0x00' }])).ok).toBe(false)
    expect((await cost(world(), [{ ...transfer(), asset: 'ETH' }])).ok).toBe(false)
  })
})

describe('the payment that is built', () => {
  it('takes no numbered place in line', async () => {
    expect(await money(world())['place']!('BTC_0_1', '{}', FROM)).toBeNull()
  })

  it('asks for the keys of the paying address and its change address first', async () => {
    expect(await build(world(), transfer(), [], null)).toEqual({ ok: true, kind: 'keys', keys: PAIR.map(({ scheme, path }) => ({ scheme, path })) })
  })

  it('pays the payee exactly the amount, the rest to the change address, at the node\'s rate, with the fee it answers', async () => {
    const funds = coin(1_000_000)
    const reply = await build(world([funds]))
    const { inputs, outputs, fee } = made(reply)
    expect(inputs).toEqual([outpoint(funds)])
    expect(outputs.map((output) => [hex.encode(output.script), output.amount])).toEqual([
      [hex.encode(decodeAddress(PAYEE)!.script), 250_000n],
      [hex.encode(ownScript(BIP84(0, 1), 'p2wpkh')), 1_000_000n - 250_000n - fee]
    ])
    expect(reply.fee).toBe(fee.toString())
    expect(fee).toBeGreaterThan(0n)
    expect(fee).toBeLessThan(10n * 250n)
  })

  it('spends the coins of the other receive addresses whose keys it is handed, and no coin still in the pool', async () => {
    const other = coin(300_000, 3)
    const w = world([coin(400_000, 0, 0, null), other])
    expect((await build(w)).words).toBe(NOT_COVERED_WORDS)
    expect(made(await build(w, transfer(), [], [...PAIR, ...keys(BIP84(3))])).inputs).toEqual([outpoint(other)])
  })

  it('pays the deposit address first with the memo in its one data output, at the rate the deposit asks when it is higher', async () => {
    const w = world([coin(1_000_000)])
    const reply = await build(w, { kind: 'deposit', to: PAYEE, amount: '250000', memo: '=:e:0x22', feeRate: '40' })
    const { outputs, fee } = made(reply)
    expect(outputs[0]!.amount).toBe(250_000n)
    expect(hex.encode(outputs[1]!.script)).toBe(hex.encode(dataScriptOf(new TextEncoder().encode('=:e:0x22'))))
    expect(outputs[1]!.amount).toBe(0n)
    expect(outputs).toHaveLength(3)
    expect(fee).toBeGreaterThanOrEqual(40n * 150n)
  })

  it.each([
    ['a payee that is not a Bitcoin address', transfer(AMOUNT, 'not-an-address'), /payee is not/],
    ['a payee of another network', transfer(AMOUNT, ownAddress(BIP84(0), 'p2wpkh', 'testnet')), /payee is not/],
    ['nothing to pay', transfer(0), /cannot be paid/],
    ['more than any payment can be', transfer(Number.MAX_SAFE_INTEGER + 2), /cannot be paid/],
    ['dust', transfer(100), /could not build/],
    ['more than the address holds', transfer(2_000_000), /does not hold enough/],
    ['a memo that does not fit', { kind: 'deposit', to: PAYEE, amount: '1000', memo: 'x'.repeat(81) }, /memo does not fit/],
    ['a facilitator rate above the bound', { kind: 'deposit', to: PAYEE, amount: '1000', feeRate: '501' }, /facilitator asks/],
    ['a move that is no payment', { kind: 'call', to: PAYEE, data: '0x00' }, /not a Bitcoin payment/]
  ])('is not built for %s', async (_name, move, words) => {
    const reply = await build(world([coin(1_000_000)]), move)
    expect(reply.ok).toBe(false)
    expect(reply.words).toMatch(words)
    expect(reply.words.length).toBeLessThanOrEqual(160)
  })

  it.each([[501, /above what Orivon pays/], [null, /could not be read/]])('is not built at a rate of %s', async (rate, words) => {
    const w = world([coin(1_000_000)])
    w.fast = rate
    expect((await build(w)).words).toMatch(words)
  })

  it('is not built over keys that are not those of the paying address', async () => {
    const reply = await money(world([coin(1_000_000)]))['build']!('BTC_0_1', transfer(), { ...FROM, address: PAYEE }, null, [], PAIR)
    expect(reply.ok).toBe(false)
  })

  it('is not built when the transaction a coin is in cannot prove its amount', async () => {
    const funds = coin(1_000_000)
    const w = world([funds])
    w.confirmations.set(funds.txid, { confirmations: 3, height: 1, raw: coin(5).raw })
    expect((await build(w)).words).toMatch(/fee of the payment cannot be known/)
  })
})

describe('a payment built while a send may still be mined', () => {
  it('spends the coin of that send, though another coin alone would pay it', async () => {
    const held = coin(300_000)
    const w = world([held, coin(900_000)])
    expect(made(await build(w, transfer(), [outpoint(held)])).inputs).toEqual([outpoint(held)])
  })

  it('spends every coin it is told of, so that none of the sends can be mined beside it', async () => {
    const first = coin(300_000)
    const second = coin(2_000, 0, 1)
    const w = world([first, second, coin(900_000)])
    expect(made(await build(w, transfer(), [outpoint(first), outpoint(second)])).inputs.sort()).toEqual([outpoint(first), outpoint(second)].sort())
  })

  it('adds another coin when the held one cannot pay the amount, or covers the amount and not the fee', async () => {
    for (const sats of [100_000, AMOUNT + 100]) {
      const held = coin(sats)
      const more = coin(900_000)
      const reply = await build(world([held, more]), transfer(), [outpoint(held)])
      expect(made(reply).inputs.sort()).toEqual([outpoint(held), outpoint(more)].sort())
      expect(amounts(reply)[0]).toBe(BigInt(AMOUNT))
    }
  })

  it('leaves the change out when it would be dust, and it goes to the fee', async () => {
    const held = coin(AMOUNT + 1_300)
    const reply = await build(world([held]), transfer(), [outpoint(held)])
    expect(amounts(reply)).toEqual([BigInt(AMOUNT)])
    expect(made(reply).fee).toBe(1_300n)
  })

  it('is refused when the held coin cannot pay it with what else is there', async () => {
    // Spending the held coin costs more than it is worth: the other coin pays the amount alone, and not with it.
    const held = coin(100)
    const w = world([held, coin(AMOUNT + 1_500)])
    expect(made(await build(w)).inputs).not.toContain(outpoint(held))
    expect((await build(w, transfer(), [outpoint(held)])).words).toBe(HELD_SHORT_WORDS)
  })

  it('is refused, and nothing is built from other coins, when a coin of a send is no longer listed or is still in the pool', async () => {
    const gone = coin(300_000)
    expect((await build(world([coin(900_000)]), transfer(), [outpoint(gone)])).words).toBe(UNLISTED_WORDS)
    const pooled = coin(300_000, 0, 0, null)
    expect((await build(world([pooled, coin(900_000)]), transfer(), [outpoint(pooled)])).words).toBe(UNLISTED_WORDS)
  })

  it('is refused when what it is told cannot be read, never passed over', async () => {
    for (const spent of [['nothing'], [`${'11'.repeat(32)}`], [5]]) expect((await build(world([coin(900_000)]), transfer(), spent as string[])).ok).toBe(false)
  })
})

describe('the payment built, read, signed and finished by the Crypto', () => {
  it('spends and pays what was built, and names the coins it spends', async () => {
    const funds = coin(1_000_000)
    const w = world([funds])
    const { operation } = made(await build(w))
    const rules = createBtcRules({ reader: () => async () => null }) as unknown as Record<string, (...args: unknown[]) => Promise<any>>
    const context = { use: async () => null }
    let given: ReturnType<typeof keys> | null = null
    let prepared = await rules['prepare']!(context, 'BTC_0_1', operation, FROM, given, {})
    while (prepared.kind === 'keys') {
      given = keys(...prepared.keys.map((ask: { path: string }) => ask.path))
      prepared = await rules['prepare']!(context, 'BTC_0_1', operation, FROM, given, {})
    }
    const signature = signBtcPayload(prepared.request, signer)
    if (!signature.ok) throw new Error(signature.reason)
    const finished = await rules['finish']!(context, 'BTC_0_1', operation, prepared.carry, signature.signature, keys(...prepared.keys.map((ask: { path: string }) => ask.path)))
    expect(finished.ok).toBe(true)
    expect(finished.sent.spends).toEqual([outpoint(funds)])
    const txHex = (decodePlain(finished.result, 262_144) as { txHex: string }).txHex
    const read = readSignedBitcoinTransaction(hex.decode(txHex))!
    expect(read.txid).toBe(finished.sent.id)
    expect(read.outputs[0]!.amount).toBe(BigInt(AMOUNT))

    expect(await money(w)['send']!('BTC_0_1', txHex)).toBe('sent')
    expect(w.sent).toEqual([txHex])
  })
})

describe('sending', () => {
  const failing = (code: string): World => ({ ...world(), broadcast: () => { throw Object.assign(new Error(code), { code }) } })

  it.each([['invalid', 'refused'], ['timeout', 'unknown'], ['closed', 'unknown'], ['unavailable', 'unknown'], ['denied', 'unknown']])('that fails with %s is %s', async (code, said) => {
    expect(await money(failing(code))['send']!('BTC_0_1', '00ff')).toBe(said)
  })

  it('is unknown when the node answers no id, and nothing is sent of bytes that are none', async () => {
    const w = world()
    w.broadcast = () => null
    expect(await money(w)['send']!('BTC_0_1', '00ff')).toBe('unknown')
    expect(await money(w)['send']!('BTC_0_1', 'zz')).toBe('refused')
    expect(w.sent).toHaveLength(1)
  })
})
