import { describe, expect, it } from 'vitest'
import { ThornodeError } from '../thornode.js'
import type { InboundAddress, ThornodeFetch } from '../thornode.js'
import { MIN_OPERATORS, agreeOnVaults, createThornodeQuorum } from '../thornode-quorum.js'
import { THORNODE_OPERATORS } from '../thornode-operators.js'

const NOW = 1_800_000_000_000
const BTC = 'bc1qvaultaddress000000000000000000000000'
const OTHER_BTC = 'bc1qanothervault0000000000000000000000'
const ETH = '0x2222222222222222222222222222222222222222'
const ROUTER = '0x3333333333333333333333333333333333333333'
const OTHER_ROUTER = '0x4444444444444444444444444444444444444444'
const FIRST = 'https://first.test'
const SECOND = 'https://second.test'
const OPERATORS = [{ operator: 'First', endpoint: FIRST }, { operator: 'Second', endpoint: SECOND }]

const wire = (chain: string, address: string, extra: object = {}): object => ({
  chain, address, halted: false, global_trading_paused: false, chain_trading_paused: false, chain_lp_actions_paused: false, gas_rate: '3', gas_rate_units: 'satsperbyte', outbound_fee: '30000', dust_threshold: '10000', ...extra
})
const btc = (extra: object = {}, address = BTC): object => wire('BTC', address, extra)
const eth = (extra: object = {}): object => wire('ETH', ETH, { router: ROUTER, gas_rate: '12', gas_rate_units: 'gwei', outbound_fee: '51000', dust_threshold: '0', ...extra })

const vault = (over: Partial<InboundAddress> = {}): InboundAddress => ({
  chain: 'BTC', address: BTC, router: null, halted: false, globalTradingPaused: false, chainTradingPaused: false, chainLpActionsPaused: false, gasRate: 3n, gasRateUnits: 'satsperbyte', outboundFee: 30_000n, dustThreshold: 10_000n, ...over
})

describe('the vaults operators agree on', () => {
  it('names a vault only when every operator that answered lists the same address and router, and says who agreed', () => {
    const { vaults, disagreements } = agreeOnVaults([
      { operator: 'First', vaults: [vault(), vault({ chain: 'ETH', address: ETH, router: ROUTER })] },
      { operator: 'Second', vaults: [vault(), vault({ chain: 'ETH', address: ETH, router: ROUTER })] }
    ])
    expect(disagreements).toEqual([])
    expect(vaults.map((entry) => [entry.chain, entry.address, entry.router, entry.agreedBy])).toEqual([['BTC', BTC, null, ['First', 'Second']], ['ETH', ETH, ROUTER, ['First', 'Second']]])
  })

  it('leaves no vault, and no router, for a chain on which the operators name different ones', () => {
    const { vaults, disagreements } = agreeOnVaults([
      { operator: 'First', vaults: [vault()] },
      { operator: 'Second', vaults: [vault({ address: OTHER_BTC })] }
    ])
    expect(vaults).toEqual([expect.objectContaining({ chain: 'BTC', address: null, router: null, agreedBy: [] })])
    expect(disagreements).toEqual([{ chain: 'BTC', named: [{ operator: 'First', address: BTC, router: null }, { operator: 'Second', address: OTHER_BTC, router: null }] }])
  })

  it('leaves no vault when the operators name the same Ethereum vault and another router', () => {
    const { vaults } = agreeOnVaults([
      { operator: 'First', vaults: [vault({ chain: 'ETH', address: ETH, router: ROUTER })] },
      { operator: 'Second', vaults: [vault({ chain: 'ETH', address: ETH, router: OTHER_ROUTER })] }
    ])
    expect(vaults).toEqual([expect.objectContaining({ chain: 'ETH', address: null, router: null, agreedBy: [] })])
  })

  it('reads an Ethereum address without regard to case and any other address exactly', () => {
    const agreed = agreeOnVaults([
      { operator: 'First', vaults: [vault({ chain: 'ETH', address: '0xAbCdEf0000000000000000000000000000000001', router: ROUTER })] },
      { operator: 'Second', vaults: [vault({ chain: 'ETH', address: '0xabcdef0000000000000000000000000000000001', router: ROUTER })] }
    ])
    expect(agreed.vaults[0]?.agreedBy).toEqual(['First', 'Second'])
    const apart = agreeOnVaults([
      { operator: 'First', vaults: [vault({ address: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' })] },
      { operator: 'Second', vaults: [vault({ address: '1boatslrhtknngkdxeeobr76b53letttpyt' })] }
    ])
    expect(apart.vaults[0]?.address).toBeNull()
  })

  it('does not take a Bitcoin address in upper case for the same address in lower case: an operator that differs in any way is one the others do not vouch for', () => {
    const { vaults } = agreeOnVaults([
      { operator: 'First', vaults: [vault({ address: BTC })] },
      { operator: 'Second', vaults: [vault({ address: BTC.toUpperCase() })] }
    ])
    expect(vaults[0]).toMatchObject({ chain: 'BTC', address: null, agreedBy: [] })
  })

  it('leaves no vault for a chain one operator does not list', () => {
    const { vaults, disagreements } = agreeOnVaults([
      { operator: 'First', vaults: [vault()] },
      { operator: 'Second', vaults: [] }
    ])
    expect(vaults[0]).toMatchObject({ chain: 'BTC', address: null, agreedBy: [] })
    expect(disagreements[0]?.named).toEqual([{ operator: 'First', address: BTC, router: null }, { operator: 'Second', address: null, router: null }])
  })

  it('shows a pause either operator reports, and the larger outbound fee and dust figures', () => {
    const { vaults } = agreeOnVaults([
      { operator: 'First', vaults: [vault({ gasRate: 3n, dustThreshold: 10_000n, outboundFee: 30_000n })] },
      { operator: 'Second', vaults: [vault({ chainTradingPaused: true, gasRate: 5n, dustThreshold: 9_000n, outboundFee: 31_000n })] }
    ])
    expect(vaults[0]).toMatchObject({ address: BTC, chainTradingPaused: true, halted: false, dustThreshold: 10_000n, outboundFee: 31_000n, agreedBy: ['First', 'Second'] })
  })

  it('takes the lower of the operators\' fee rates, so one operator can only lower the rate a deposit must pay', () => {
    const rate = (first: bigint | null, second: bigint | null): bigint | null => agreeOnVaults([
      { operator: 'First', vaults: [vault({ gasRate: first })] },
      { operator: 'Second', vaults: [vault({ gasRate: second })] }
    ]).vaults[0]?.gasRate ?? null
    expect(rate(3n, 499n)).toBe(3n)
    expect(rate(499n, 3n)).toBe(3n)
    expect(rate(3n, 3n)).toBe(3n)
    expect(rate(3n, null)).toBeNull()
    expect(rate(null, 499n)).toBeNull()
  })

  it('counts an operator once however many endpoints it runs', () => {
    const { vaults } = agreeOnVaults([
      { operator: 'First', vaults: [vault()] },
      { operator: 'First', vaults: [vault()] }
    ])
    expect(vaults[0]?.agreedBy).toEqual(['First'])
  })

  it('needs at least two operators', () => {
    expect(MIN_OPERATORS).toBe(2)
  })
})

describe('the operators asked', () => {
  it('lists distinct operators, so one cannot stand for two', () => {
    expect(new Set(THORNODE_OPERATORS.map((entry) => entry.operator)).size).toBe(THORNODE_OPERATORS.length)
    expect(THORNODE_OPERATORS.every((entry) => entry.endpoint.startsWith('https://'))).toBe(true)
  })

  it('ships two operators run by different parties on different hosts, so a swap can be offered', () => {
    expect(THORNODE_OPERATORS.map((entry) => entry.operator)).toEqual(['Nine Realms', 'Liquify'])
    expect(new Set(THORNODE_OPERATORS.map((entry) => new URL(entry.endpoint).host)).size).toBe(THORNODE_OPERATORS.length)
    expect(THORNODE_OPERATORS.length).toBeGreaterThanOrEqual(MIN_OPERATORS)
  })

})

type Answer = Response | Error | undefined
interface World { first: Record<string, Answer>, second: Record<string, Answer> }

const reply = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status })

function rig (world: World, log: string[] = []) {
  const asked: string[] = []
  const fetch: ThornodeFetch = async (url) => {
    asked.push(url)
    const side = url.startsWith(FIRST) ? world.first : world.second
    const path = url.slice(url.startsWith(FIRST) ? FIRST.length : SECOND.length).split('?')[0] ?? ''
    const answer = side[path]
    if (answer instanceof Error) throw answer
    return answer === undefined ? new Response('not found', { status: 404 }) : answer.clone()
  }
  const quorum = createThornodeQuorum({ fetch, operators: OPERATORS, now: () => NOW, log: (line) => { log.push(line) } })
  return { quorum, asked }
}

const INBOUND = '/thorchain/inbound_addresses'
const same = (): World => ({ first: { [INBOUND]: reply([btc(), eth()]) }, second: { [INBOUND]: reply([btc(), eth()]) } })

describe('the vaults of two operators', () => {
  it('are asked of every operator and returned as the vaults they agree on', async () => {
    const { quorum, asked } = rig(same())
    const vaults = await quorum.inboundAddresses()
    expect(asked.sort()).toEqual([`${FIRST}${INBOUND}`, `${SECOND}${INBOUND}`])
    expect(vaults.map((entry) => [entry.chain, entry.agreedBy])).toEqual([['BTC', ['First', 'Second']], ['ETH', ['First', 'Second']]])
  })

  it('are returned with no vault for a chain they differ on, and the two answers are logged', async () => {
    const log: string[] = []
    const { quorum } = rig({ first: { [INBOUND]: reply([btc(), eth()]) }, second: { [INBOUND]: reply([btc({}, OTHER_BTC), eth()]) } }, log)
    const vaults = await quorum.inboundAddresses()
    expect(vaults.map((entry) => [entry.chain, entry.address, entry.agreedBy.length])).toEqual([['BTC', null, 0], ['ETH', ETH, 2]])
    expect(log).toHaveLength(1)
    expect(log[0]).toContain('BTC')
    expect(log[0]).toContain(`First ${BTC}`)
    expect(log[0]).toContain(`Second ${OTHER_BTC}`)
  })

  it('are refused as unavailable when one operator does not answer, and the one that did not is logged', async () => {
    const log: string[] = []
    const { quorum } = rig({ first: { [INBOUND]: reply([btc()]) }, second: { [INBOUND]: new Error('connection refused') } }, log)
    await expect(quorum.inboundAddresses()).rejects.toMatchObject({ name: 'ThornodeError', failure: 'unavailable' })
    expect(log.join('\n')).toContain('Second')
  })

  it('are returned with no fee rate, and the operator that gave none is logged, when one operator leaves the rate out', async () => {
    const log: string[] = []
    const { gas_rate: _left, ...bare } = btc() as Record<string, unknown>
    const { quorum } = rig({ first: { [INBOUND]: reply([btc()]) }, second: { [INBOUND]: reply([bare]) } }, log)
    const [vault] = await quorum.inboundAddresses()
    expect(vault).toMatchObject({ chain: 'BTC', address: BTC, gasRate: null, agreedBy: ['First', 'Second'] })
    expect(log).toEqual([expect.stringContaining('Second gave no fee rate for BTC')])
  })

  it('are refused as unavailable when one operator answers what is not a list of vaults', async () => {
    const { quorum } = rig({ first: { [INBOUND]: reply([btc()]) }, second: { [INBOUND]: reply({ message: 'busy' }) } })
    await expect(quorum.inboundAddresses()).rejects.toBeInstanceOf(ThornodeError)
  })

  it('are not asked of a list that names one server twice, however the operators are called', () => {
    const fetch: ThornodeFetch = async () => reply([btc()])
    expect(() => createThornodeQuorum({ fetch, operators: [{ operator: 'First', endpoint: FIRST }, { operator: 'Second', endpoint: `${FIRST}/other/path` }], now: () => NOW })).toThrow(/same origin/)
    expect(() => createThornodeQuorum({ fetch, operators: [{ operator: 'First', endpoint: FIRST }, { operator: 'Second', endpoint: SECOND }], now: () => NOW })).not.toThrow()
  })

  it('are refused when there is one operator only', async () => {
    const fetch: ThornodeFetch = async () => reply([btc()])
    const quorum = createThornodeQuorum({ fetch, operators: [{ operator: 'First', endpoint: FIRST }], now: () => NOW })
    await expect(quorum.inboundAddresses()).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('carry the pause one operator reports', async () => {
    const { quorum } = rig({ first: { [INBOUND]: reply([btc()]) }, second: { [INBOUND]: reply([btc({ halted: true, chain_trading_paused: true })]) } })
    const [vault] = await quorum.inboundAddresses()
    expect(vault).toMatchObject({ address: BTC, halted: true, chainTradingPaused: true, agreedBy: ['First', 'Second'] })
  })
})

describe('a quote and a deposit\'s status', () => {
  const QUOTE_PATH = '/thorchain/quote/swap'
  const QUOTE = { fees: { asset: 'ETH.ETH', affiliate: '0', outbound: '1', liquidity: '1', total: '2', slippage_bps: 2, total_bps: 12 }, expiry: NOW / 1000 + 900, expected_amount_out: '5214000' }
  const request = { from: 'BTC.BTC', to: 'ETH.ETH', amount: 100_000n }
  const STATUS = { planned_out_txs: [], out_txs: [], stages: { inbound_observed: { completed: true }, inbound_finalised: { completed: true }, swap_status: { pending: false }, swap_finalised: { completed: true }, outbound_signed: { completed: true } } }

  it('are no price when one operator alone answers, as one names no vault', async () => {
    const { quorum } = rig({ first: { [QUOTE_PATH]: new Error('down') }, second: { [QUOTE_PATH]: reply(QUOTE) } })
    await expect(quorum.quote(request)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('that name a destination come from the operator that answers when the other does not', async () => {
    const { quorum, asked } = rig({ first: { [QUOTE_PATH]: new Error('down') }, second: { [QUOTE_PATH]: reply(QUOTE) } })
    expect((await quorum.quote({ ...request, destination: ETH })).expectedAmountOut).toBe(5_214_000n)
    expect(asked.map((url) => new URL(url).origin)).toEqual([FIRST, SECOND])
  })

  it('come from the other when one answers with a server error', async () => {
    const { quorum } = rig({ first: { [QUOTE_PATH]: reply({ message: 'busy' }, 503) }, second: { [QUOTE_PATH]: reply(QUOTE) } })
    expect((await quorum.quote({ ...request, destination: ETH })).expectedAmountOut).toBe(5_214_000n)
  })

  it('are asked of every operator, and the one that pays out most is taken when they are close', async () => {
    const { quorum, asked } = rig({ first: { [QUOTE_PATH]: reply({ ...QUOTE, expected_amount_out: '5100000' }) }, second: { [QUOTE_PATH]: reply(QUOTE) } })
    expect((await quorum.quote(request)).expectedAmountOut).toBe(5_214_000n)
    expect(asked).toHaveLength(2)
  })

  it('are refused when the operators price the swap far apart', async () => {
    const { quorum } = rig({ first: { [QUOTE_PATH]: reply({ ...QUOTE, expected_amount_out: '2000000' }) }, second: { [QUOTE_PATH]: reply(QUOTE) } })
    await expect(quorum.quote(request)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('that name a destination are asked of one operator', async () => {
    const { quorum, asked } = rig({ first: { [QUOTE_PATH]: reply(QUOTE) }, second: { [QUOTE_PATH]: reply(QUOTE) } })
    await quorum.quote({ ...request, destination: ETH })
    expect(asked).toHaveLength(1)
  })

  it('are refused as unavailable when no operator answers', async () => {
    const { quorum } = rig({ first: { [QUOTE_PATH]: new Error('down') }, second: { [QUOTE_PATH]: new Error('down') } })
    await expect(quorum.quote(request)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('refuse a request that is not well formed before any operator is asked', async () => {
    const { quorum, asked } = rig(same())
    await expect(quorum.quote({ ...request, amount: 0n })).rejects.toMatchObject({ failure: 'invalid' })
    expect(asked).toEqual([])
  })

  it('answer null for a deposit the first operator has not seen, and the second is not asked', async () => {
    const { quorum, asked } = rig({ ...same(), second: { ...same().second, [`/thorchain/tx/status/${'AB'.repeat(32)}`]: reply(STATUS) } })
    expect(await quorum.depositStatus('AB'.repeat(32))).toBeNull()
    expect(asked.map((url) => new URL(url).origin)).toEqual([FIRST])
  })

  it('come from the second operator when the first cannot be reached, or answers a server error', async () => {
    const path = `/thorchain/tx/status/${'AB'.repeat(32)}`
    for (const down of [new Error('connection refused'), reply({ message: 'busy' }, 503)]) {
      const { quorum, asked } = rig({ first: { [path]: down }, second: { [path]: reply(STATUS) } })
      expect(await quorum.depositStatus('AB'.repeat(32))).toMatchObject({ swapFinalised: true })
      expect(asked.map((url) => new URL(url).origin)).toEqual([FIRST, SECOND])
    }
  })

  it('answer null, not unavailable, for a deposit that every operator that answered has not seen', async () => {
    const path = `/thorchain/tx/status/${'AB'.repeat(32)}`
    const { quorum } = rig({ first: { [path]: new Error('down') }, second: {} })
    expect(await quorum.depositStatus('AB'.repeat(32))).toBeNull()
  })

  it('are unavailable when no operator can be reached', async () => {
    const path = `/thorchain/tx/status/${'AB'.repeat(32)}`
    const { quorum } = rig({ first: { [path]: new Error('down') }, second: { [path]: reply({ message: 'busy' }, 502) } })
    await expect(quorum.depositStatus('AB'.repeat(32))).rejects.toMatchObject({ failure: 'unavailable' })
  })
})
