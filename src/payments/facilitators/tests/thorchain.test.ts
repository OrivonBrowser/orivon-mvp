import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../assets.js'
import { checkQuotedLeg } from '../../check-quote.js'
import { APPROVAL_GAS, DEPOSIT_GAS_LIMIT, MAX_BTC_FEE_RATE, TOKEN_DEPOSIT_GAS } from '../../fees.js'
import { changesOnPrepare, FeeUnreadable } from '../../facilitator.js'
import type { Leg, LegRequest } from '../../types.js'
import { MAX_QUOTE_CALLS, THORCHAIN_ID, THORCHAIN_ORIGIN, ThorchainRefusal, createThorchainFacilitator } from '../thorchain.js'
import { MAX_OP_RETURN_BYTES } from '../thorchain-memo.js'
import { BTC_DESTINATION, ETH_DESTINATION, LIMITS, NOW, OWN_BTC, ROUTER, BTC_VAULT, createNode, deps, vault } from './thorchain-support.js'
import type { Node } from './thorchain-support.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const request = (from: LegRequest['from'], to: LegRequest['to'], amount: bigint): LegRequest => ({ from, to, amount })

function setup (over: Parameters<typeof deps>[1] = {}): { node: Node, facilitator: ReturnType<typeof createThorchainFacilitator> } {
  const node = createNode()
  return { node, facilitator: createThorchainFacilitator(deps(node, over)) }
}

async function legOf (facilitator: ReturnType<typeof setup>['facilitator'], asked: LegRequest): Promise<Leg> {
  const [raw] = await facilitator.quote(asked)
  const checked = checkQuotedLeg(raw, asked, facilitator, NOW, LIMITS)
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return checked.leg
}

describe('the pairs it serves', () => {
  it('serves Bitcoin against Ether or USDC, either way round, and nothing else', () => {
    const { facilitator } = setup()
    const serves = (a: LegRequest['from'], b: LegRequest['to']): boolean => facilitator.serves?.(a, b) ?? false
    expect([serves(BITCOIN_ASSET, ETH), serves(BITCOIN_ASSET, USDC), serves(ETH, BITCOIN_ASSET), serves(USDC, BITCOIN_ASSET)]).toEqual([true, true, true, true])
    expect([serves(ETH, USDC), serves(USDC, ETH), serves(BITCOIN_ASSET, BITCOIN_ASSET), serves(ETH, ETH)]).toEqual([false, false, false, false])
    expect(serves(BITCOIN_ASSET, ethereumAsset('sepolia', 'ETH'))).toBe(false)
    expect(serves(BITCOIN_ASSET, ethereumAsset('mainnet', 'USDT'))).toBe(false)
    expect(serves(BITCOIN_ASSET, { code: 'ETH_0_1', asset: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' })).toBe(false)
  })

  it('serves nothing while a mainnet receipt cannot be proven', () => {
    const { facilitator } = setup({ receiptsProvable: () => false })
    expect(facilitator.serves?.(BITCOIN_ASSET, ETH)).toBe(false)
  })
})

describe('a quote', () => {
  it.each([
    ['Bitcoin for Ether', BITCOIN_ASSET, ETH, 50_000_000_000_000_000n],
    ['Bitcoin for USDC', BITCOIN_ASSET, USDC, 100_000_000n],
    ['Ether for Bitcoin', ETH, BITCOIN_ASSET, 100_000n],
    ['USDC for Bitcoin', USDC, BITCOIN_ASSET, 100_000n]
  ])('prices %s with an input that pays out at least the amount asked, in network custody', async (_name, from, to, amount) => {
    const { facilitator } = setup()
    const leg = await legOf(facilitator, request(from, to, amount))
    expect(leg).toMatchObject({ mechanism: 'swap', custody: 'network', facilitator: THORCHAIN_ID, provider: THORCHAIN_ORIGIN, from, to })
    expect(leg.inputs).toMatchObject({ custody: 'network', whoCanStop: ['network'] })
    expect(leg.output).toBeGreaterThanOrEqual(amount)
    expect(leg.input).toBeGreaterThan(0n)
    expect(leg.fee.asset).toEqual(to)
    expect(leg.fee.amount).toBeGreaterThan(0n)
    expect(leg.target).toBeUndefined()
  })

  it('takes the expiry and the duration from the node', async () => {
    const { facilitator } = setup()
    const leg = await legOf(facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    expect(leg.expiresAt).toBe(NOW + 600_000)
    expect(leg.duration).toEqual({ expected: 630, worst: 3600 })
  })

  it('asks the node for the pair and the amount alone, and never for more than the call limit', async () => {
    const { node, facilitator } = setup()
    await facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))
    expect(node.quotes.length).toBeGreaterThanOrEqual(2)
    expect(node.quotes.length).toBeLessThanOrEqual(MAX_QUOTE_CALLS)
    for (const asked of node.quotes) expect(Object.keys(asked).sort()).toEqual(['amount', 'from', 'to'])
  })

  it('writes an Ethereum token in its whole contract notation and a pair in capitals', async () => {
    const { node, facilitator } = setup()
    await facilitator.quote(request(BITCOIN_ASSET, USDC, 100_000_000n))
    expect(node.quotes[0]).toMatchObject({ from: 'BTC.BTC', to: 'ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48' })
  })

  it('asks for an input that is a whole number of the asset: Ether in steps of ten gigawei, USDC in micro units', async () => {
    const { facilitator } = setup()
    expect((await legOf(facilitator, request(ETH, BITCOIN_ASSET, 100_000n))).input % 10n ** 10n).toBe(0n)
    expect((await legOf(facilitator, request(USDC, BITCOIN_ASSET, 100_000n))).input).toBeGreaterThan(0n)
  })

  it('reads the vault list before it quotes and offers nothing for a chain that is halted or paused', async () => {
    for (const over of [{ halted: true }, { globalTradingPaused: true }, { chainTradingPaused: true }, { address: null }]) {
      const { node, facilitator } = setup()
      node.vaults = [vault('BTC', over), vault('ETH')]
      expect(await facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n)), JSON.stringify(over)).toEqual([])
      expect(node.quotes).toEqual([])
    }
  })

  it('offers nothing when the Ethereum vault lists a router that is not the pinned one, or a vault that is not an address', async () => {
    for (const over of [{ router: '0x5555555555555555555555555555555555555555' }, { router: null }, { address: 'not an address' }]) {
      const { node, facilitator } = setup()
      node.vaults = [vault('BTC'), vault('ETH', over)]
      expect(await facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n)), JSON.stringify(over)).toEqual([])
    }
  })

  it('offers nothing when the node is down, prices the fee in another asset, quotes below its own minimum or names a vault of another list', async () => {
    const down = setup()
    down.node.down = true
    expect(await down.facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])

    const asset = setup()
    asset.node.shape = (quote) => ({ ...quote, fees: { ...quote.fees, asset: 'ETH.USDC-0X1234567' } })
    expect(await asset.facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])

    const small = setup()
    expect(await small.facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 10n))).toEqual([])

    const other = setup()
    other.node.shape = (quote) => ({ ...quote, inboundAddress: '0x6666666666666666666666666666666666666666' })
    expect(await other.facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])

    const router = setup()
    router.node.shape = (quote) => ({ ...quote, router: '0x5555555555555555555555555555555555555555' })
    expect(await router.facilitator.quote(request(ETH, BITCOIN_ASSET, 100_000n))).toEqual([])
  })

  it('offers nothing for a lapsed quote, an empty one, or an amount that is not units', async () => {
    const lapsed = setup()
    lapsed.node.shape = (quote) => ({ ...quote, expiresAt: NOW })
    expect(await lapsed.facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])
    const empty = setup()
    empty.node.shape = (quote) => ({ ...quote, expectedAmountOut: 0n })
    expect(await empty.facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])
    const { facilitator } = setup()
    expect(await facilitator.quote(request(BITCOIN_ASSET, ETH, 0n))).toEqual([])
  })

  it('offers nothing when the wallet is not on Ethereum mainnet or a mainnet receipt cannot be proven', async () => {
    expect(await setup({ ethereumChain: async () => 11155111 }).facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])
    expect(await setup({ ethereumChain: async () => null }).facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])
    expect(await setup({ receiptsProvable: () => false }).facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])
  })

  it('offers nothing when the price does not settle within the call limit', async () => {
    const { node, facilitator } = setup()
    node.shape = (quote, asked) => ({ ...quote, expectedAmountOut: asked.amount === 1_000_000n ? quote.expectedAmountOut : 1n })
    expect(await facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toEqual([])
    expect(node.quotes.length).toBeLessThanOrEqual(MAX_QUOTE_CALLS)
  })
})

describe('prepare', () => {
  async function prepared (pair: [LegRequest['from'], LegRequest['to'], bigint], destination: string, change: Parameters<typeof setup>[0] = {}) {
    const { node, facilitator } = setup(change)
    const leg = await legOf(facilitator, request(pair[0], pair[1], pair[2]))
    node.quotes.length = 0
    return { node, facilitator, leg, done: await facilitator.prepare(leg, { destination, refund: { kind: 'address', address: OWN_BTC } }) }
  }

  it('sends the destination alone in one quote and returns the vault for Bitcoin', async () => {
    const { node, leg, done } = await prepared([BITCOIN_ASSET, ETH, 10n ** 16n], ETH_DESTINATION)
    expect(node.quotes).toHaveLength(1)
    expect(node.quotes[0]).toMatchObject({ from: 'BTC.BTC', to: 'ETH.ETH', destination: ETH_DESTINATION })
    expect(node.quotes[0]?.refundAddress).toBeUndefined()
    expect(node.quotes[0]?.toleranceBps).toBeUndefined()
    expect(done).toEqual({ input: leg.input, output: leg.output, fee: leg.fee, target: BTC_VAULT })
    expect(changesOnPrepare(leg, done)).toEqual([])
  })

  it('returns the pinned router as the target for an Ethereum deposit', async () => {
    const { leg, done } = await prepared([ETH, BITCOIN_ASSET, 100_000n], BTC_DESTINATION)
    expect(done.target).toBe(ROUTER)
    expect(changesOnPrepare(leg, done)).toEqual([])
  })

  it('sends nothing of the destination before prepare, whatever a sheet renders', async () => {
    const { node, facilitator } = setup()
    for (let at = 0; at < 3; at += 1) await facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))
    expect(node.quotes.filter((asked) => asked.destination !== undefined || asked.refundAddress !== undefined)).toEqual([])
  })

  it('keeps what the person confirmed when the price moved their way, and reports a price that moved against them', async () => {
    const better = setup()
    const leg = await legOf(better.facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    better.node.shape = (quote) => ({ ...quote, expectedAmountOut: quote.expectedAmountOut * 2n, fees: { ...quote.fees, total: 1n } })
    const kept = await better.facilitator.prepare(leg, { destination: ETH_DESTINATION })
    expect(kept).toMatchObject({ output: leg.output, fee: leg.fee })

    const worse = setup()
    const first = await legOf(worse.facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    worse.node.shape = (quote) => ({ ...quote, expectedAmountOut: quote.expectedAmountOut / 2n, fees: { ...quote.fees, total: quote.fees.total * 2n } })
    const lower = await worse.facilitator.prepare(first, { destination: ETH_DESTINATION })
    expect(lower.output).toBeLessThan(first.output)
    expect(changesOnPrepare(first, lower)).toEqual(expect.arrayContaining(['output', 'fee']))
  })

  it.each([
    ['another destination', (memo: string) => memo.replace(ETH_DESTINATION, '0x7777777777777777777777777777777777777777')],
    ['an affiliate', (memo: string) => `${memo}:thor1attacker:900`],
    ['another asset', (memo: string) => memo.replace('ETH.ETH', 'ETH.USDC-EB48')],
    ['a refund address', (memo: string) => memo.replace(ETH_DESTINATION, `${ETH_DESTINATION}/bc1qrefund`)],
    ['a payout handed to a contract', (memo: string) => `${memo}::0:agg:0xabc:1`],
    ['a synth', (memo: string) => memo.replace('ETH.ETH', 'ETH/ETH')],
    ['no swap at all', () => 'OUT:ABCDEF']
  ])('refuses a node whose memo names %s', async (_name, change) => {
    const { node, facilitator } = setup()
    const leg = await legOf(facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    node.shape = (quote) => ({ ...quote, memo: quote.memo === null ? null : change(quote.memo) })
    await expect(facilitator.prepare(leg, { destination: ETH_DESTINATION })).rejects.toMatchObject({ name: 'ThorchainRefusal', reason: 'memo' })
  })

  it('refuses a node that wrote no memo, a router that is not pinned, a lapsed quote and a deposit under the minimum', async () => {
    const cases: [string, (quote: Parameters<Node['shape']>[0]) => Parameters<Node['shape']>[0], string][] = [
      ['no memo', (quote) => ({ ...quote, memo: null }), 'memo'],
      ['another router', (quote) => ({ ...quote, router: '0x5555555555555555555555555555555555555555' }), 'quote'],
      ['a lapsed quote', (quote) => ({ ...quote, expiresAt: NOW - 1 }), 'quote'],
      ['a minimum above the input', (quote) => ({ ...quote, recommendedMinAmountIn: 10n ** 15n }), 'quote'],
      ['a dust threshold above the input', (quote) => ({ ...quote, dustThreshold: 10n ** 15n }), 'quote']
    ]
    for (const [name, change, reason] of cases) {
      const { node, facilitator } = setup()
      const leg = await legOf(facilitator, request(ETH, BITCOIN_ASSET, 100_000n))
      node.shape = change
      await expect(facilitator.prepare(leg, { destination: BTC_DESTINATION }), name).rejects.toMatchObject({ reason })
    }
  })

  it('refuses when the chain has been halted since the quote, and when the node cannot be reached', async () => {
    const { node, facilitator } = setup()
    const leg = await legOf(facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    node.vaults = [vault('BTC', { halted: true }), vault('ETH')]
    await expect(facilitator.prepare(leg, { destination: ETH_DESTINATION })).rejects.toMatchObject({ reason: 'halted' })
    node.vaults = [vault('BTC'), vault('ETH')]
    node.down = true
    await expect(facilitator.prepare(leg, { destination: ETH_DESTINATION })).rejects.toMatchObject({ reason: 'vault' })
  })

  it('offers no route, and refuses a leg quoted before, while fewer than two operators name the vaults', async () => {
    const { node, facilitator } = setup()
    const leg = await legOf(facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    for (const [name, vaults] of [
      ['an operator alone names the deposit chain', [vault('BTC', { agreedBy: ['First'] }), vault('ETH')]],
      ['the operators differ on the deposit chain', [vault('BTC', { address: null, router: null, agreedBy: [] }), vault('ETH')]],
      ['the operators differ on the payout chain', [vault('BTC'), vault('ETH', { address: null, router: null, agreedBy: [] })]],
      ['one operator named twice', [vault('BTC', { agreedBy: ['First', 'First'] }), vault('ETH')]]
    ] as const) {
      node.vaults = [...vaults]
      expect(await facilitator.quote(request(BITCOIN_ASSET, ETH, 10n ** 16n)), name).toEqual([])
      await expect(facilitator.prepare(leg, { destination: ETH_DESTINATION }), name).rejects.toMatchObject({ reason: 'disagreement', message: expect.stringMatching(/operators do not agree/) })
    }
  })

  it('refuses a destination that is not an address of the chain it pays out on, or that could not give the funds back', async () => {
    const { facilitator } = setup()
    const toEther = await legOf(facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    const toBitcoin = await legOf(facilitator, request(ETH, BITCOIN_ASSET, 100_000n))
    for (const destination of [BTC_DESTINATION, 'nope', '0x0000000000000000000000000000000000000000', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', '']) {
      await expect(facilitator.prepare(toEther, { destination }), destination).rejects.toMatchObject({ reason: 'destination' })
    }
    for (const destination of [ETH_DESTINATION, 'nope', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5', 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2']) {
      await expect(facilitator.prepare(toBitcoin, { destination }), destination).rejects.toMatchObject({ reason: 'destination' })
    }
  })

  it('refuses an Ether payout to a contract, which the router sends to with 2300 gas and takes back when that fails, and one whose code cannot be read', async () => {
    const reads: string[] = []
    const holds = new Map<string, Uint8Array>([[ETH_DESTINATION, Uint8Array.of(0x60, 0x80)]])
    const { facilitator } = setup({ code: async (address) => { reads.push(address); return holds.get(address) ?? new Uint8Array() } })
    const toEther = await legOf(facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    await expect(facilitator.prepare(toEther, { destination: ETH_DESTINATION })).rejects.toMatchObject({ name: 'ThorchainRefusal', reason: 'destination', message: expect.stringMatching(/contract/) })
    expect(reads).toEqual([ETH_DESTINATION])
    expect(await facilitator.prepare(toEther, { destination: '0x7777777777777777777777777777777777777777' })).toMatchObject({ target: BTC_VAULT })
    const broken = setup({ code: async () => { throw new Error('no node') } })
    await expect(broken.facilitator.prepare(await legOf(broken.facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n)), { destination: ETH_DESTINATION })).rejects.toMatchObject({ reason: 'unchecked' })
  })

  it('says before any funds move why a later leg\'s payee is refused, with the checks prepare makes and no word to the node', async () => {
    const reads: string[] = []
    const holds = new Map<string, Uint8Array>([[ETH_DESTINATION, Uint8Array.of(0x60, 0x80)]])
    const { node, facilitator } = setup({ code: async (address) => { reads.push(address); return holds.get(address) ?? new Uint8Array() } })
    const toEther = await legOf(facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    const toBitcoin = await legOf(facilitator, request(ETH, BITCOIN_ASSET, 100_000n))
    const asked = node.quotes.length
    const check = async (leg: Leg, destination: string): Promise<string | undefined> => await facilitator.checkDestination?.(leg, destination)
    expect(await check(toEther, ETH_DESTINATION)).toMatch(/2300-gas stipend/)
    for (const destination of [BTC_DESTINATION, 'nope', '0x0000000000000000000000000000000000000000', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', '']) {
      expect(await check(toEther, destination), destination).toBeDefined()
    }
    expect(await check(toEther, '0x7777777777777777777777777777777777777777')).toBeUndefined()
    expect(await check(toBitcoin, ETH_DESTINATION)).toBeDefined()
    expect(await check(toBitcoin, BTC_DESTINATION)).toBeUndefined()
    expect(await check({ ...toEther, facilitator: 'builtin:other' }, '0x7777777777777777777777777777777777777777')).toBeDefined()
    expect(node.quotes.length).toBe(asked)
    expect(reads).toContain(ETH_DESTINATION)
    const broken = setup({ code: async () => { throw new Error('no node') } })
    expect(await broken.facilitator.checkDestination?.(await legOf(broken.facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n)), ETH_DESTINATION)).toMatch(/could not be checked/)
  })

  it('does not read the code of a destination whose payout is not Ether', async () => {
    const reads: string[] = []
    const { facilitator } = setup({ code: async (address) => { reads.push(address); return Uint8Array.of(1) } })
    await facilitator.prepare(await legOf(facilitator, request(ETH, BITCOIN_ASSET, 100_000n)), { destination: BTC_DESTINATION })
    await facilitator.prepare(await legOf(facilitator, request(BITCOIN_ASSET, USDC, 10n ** 8n)), { destination: ETH_DESTINATION })
    expect(reads).toEqual([])
  })

  it('refuses a leg of another facilitator or another mechanism', async () => {
    const { facilitator } = setup()
    const leg = await legOf(facilitator, request(BITCOIN_ASSET, ETH, 10n ** 16n))
    await expect(facilitator.prepare({ ...leg, facilitator: 'builtin:other' }, { destination: ETH_DESTINATION })).rejects.toMatchObject({ reason: 'leg' })
    await expect(facilitator.prepare({ ...leg, mechanism: 'transfer' }, { destination: ETH_DESTINATION })).rejects.toMatchObject({ reason: 'leg' })
    await expect(facilitator.prepare({ ...leg, from: ETH, to: USDC }, { destination: ETH_DESTINATION })).rejects.toMatchObject({ reason: 'leg' })
  })

  it('refuses an Ether input that has digits THORChain does not count', async () => {
    const { facilitator } = setup()
    const leg = await legOf(facilitator, request(ETH, BITCOIN_ASSET, 100_000n))
    await expect(facilitator.prepare({ ...leg, input: leg.input + 1n }, { destination: BTC_DESTINATION })).rejects.toMatchObject({ reason: 'amount' })
  })
})

describe('the network fee of the deposit a quote is for', () => {
  const FEE_CAP = 30_000_000_000n
  const gas = (units: bigint): { kind: 'gas', asset: typeof ETH, amount: bigint } => ({ kind: 'gas', asset: ETH, amount: units * FEE_CAP })

  it('is the most gas the Ether deposit may be given, at the fee cap, in Ether', async () => {
    const leg = await legOf(setup().facilitator, request(ETH, BITCOIN_ASSET, 100_000n))
    expect(leg.network).toEqual(gas(DEPOSIT_GAS_LIMIT))
  })

  it('is the gas of the allowance and the deposit for a token, in Ether', async () => {
    const leg = await legOf(setup().facilitator, request(USDC, BITCOIN_ASSET, 100_000n))
    expect(leg.network).toEqual(gas(TOKEN_DEPOSIT_GAS + APPROVAL_GAS))
  })

  it.each([
    ['the rate of the wallet when it is above THORChain\'s', 10, 3n, 10],
    ['the rate of THORChain when it is above the wallet\'s', 2, 7n, 7],
    ['the rate of the wallet, rounded up to a whole satoshi per virtual byte', 10.2, 3n, 11],
    ['the rate of the wallet when THORChain names none', 4, null, 4]
  ])('is, for a Bitcoin deposit, %s, with the memo\'s data output', async (_name, wallet, listed, rate) => {
    const node = createNode()
    node.vaults = [vault('BTC', { gasRate: listed }), vault('ETH')]
    const leg = await legOf(createThorchainFacilitator(deps(node, { bitcoinFeeRate: async () => wallet })), request(BITCOIN_ASSET, ETH, 10n ** 16n))
    expect(leg.network).toEqual({ kind: 'bitcoin', rate, dataBytes: MAX_OP_RETURN_BYTES })
  })

  it('offers no Ether deposit while the going fee cannot be read or is above what the browser pays, and says the fee could not be read', async () => {
    for (const fees of [null, { maxFeePerGas: 10n ** 12n, maxPriorityFeePerGas: 1n }]) {
      await expect(createThorchainFacilitator(deps(createNode(), { ethereumFees: async () => fees })).quote(request(ETH, BITCOIN_ASSET, 100_000n))).rejects.toBeInstanceOf(FeeUnreadable)
    }
  })

  it('offers no Bitcoin deposit while the rate cannot be read or is above what the browser pays, and says the fee could not be read', async () => {
    for (const rate of [null, MAX_BTC_FEE_RATE + 1, 0]) {
      await expect(createThorchainFacilitator(deps(createNode(), { bitcoinFeeRate: async () => rate })).quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).rejects.toBeInstanceOf(FeeUnreadable)
    }
  })

  it('does not look at the fee of the chain a deposit does not leave from', async () => {
    const wrong = { ethereumFees: async () => null }
    expect(await createThorchainFacilitator(deps(createNode(), wrong)).quote(request(BITCOIN_ASSET, ETH, 10n ** 16n))).toHaveLength(1)
    expect(await createThorchainFacilitator(deps(createNode(), { bitcoinFeeRate: async () => null })).quote(request(ETH, BITCOIN_ASSET, 100_000n))).toHaveLength(1)
  })
})
