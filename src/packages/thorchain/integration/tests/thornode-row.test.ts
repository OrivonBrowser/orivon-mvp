// test:changed reads src/standards/
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import { THORNODE_OPERATORS } from '../thornode-operators.js'
import { THORNODE_CODE, THORNODE_SERVERS } from '../declaration.js'
import { VAULTS_CONDITION, VAULTS_WORDS, createThornodeRow } from '../thornode-row.js'
import type { ThornodeRowOptions } from '../thornode-row.js'

const ENDPOINT = 'https://thornode.test'
const SECOND = 'https://thornode-two.test'
const OPERATORS = [{ operator: 'First', endpoint: ENDPOINT }, { operator: 'Second', endpoint: SECOND }]
const NOW = 1_800_000_000_000
const HASH = 'AB'.repeat(32)
const DESTINATION = '0x1111111111111111111111111111111111111111'
const VAULT_ADDRESS = 'bc1qvaultaddress000000000000000000000000'
const registry = createStandardRegistry(OFFICIAL_MODULES)

const QUOTE = {
  inbound_address: VAULT_ADDRESS,
  inbound_confirmation_seconds: 600,
  fees: { asset: 'ETH.ETH', affiliate: '0', outbound: '31000', liquidity: '6354', total: '37354', slippage_bps: 2, total_bps: 12 },
  expiry: NOW / 1000 + 900,
  dust_threshold: '10000',
  recommended_min_amount_in: '26000',
  expected_amount_out: '5214000',
  total_swap_seconds: 630
}
const VAULT = { chain: 'BTC', address: VAULT_ADDRESS, halted: false, global_trading_paused: false, chain_trading_paused: false, chain_lp_actions_paused: false, gas_rate: '3', gas_rate_units: 'satsperbyte', outbound_fee: '30000', dust_threshold: '10000' }
const STATUS = {
  planned_out_txs: [{ chain: 'ETH', to_address: DESTINATION.slice(2), coin: { asset: 'ETH.ETH', amount: '5100000' }, refund: false }],
  out_txs: [{ id: 'CD'.repeat(32), chain: 'ETH', to_address: DESTINATION, coins: [{ asset: 'ETH.ETH', amount: '5100000' }], memo: `OUT:${HASH}` }],
  stages: { inbound_observed: { completed: true }, inbound_finalised: { completed: true }, swap_status: { pending: false }, swap_finalised: { completed: true }, outbound_signed: { completed: true } }
}

const json = (value: unknown, status = 200): { body: string, status: number } => ({ body: JSON.stringify(value), status })

type Answers = (url: string) => { body: string, status: number } | Error | undefined

/** The `refusal` of the page's host: an error the test can tell from every other failure. */
const refusal = (reason: string): Error => Object.assign(new Error(reason), { refused: true })

const contextOf = (over: Partial<IntegrationCallContext> = {}): IntegrationCallContext =>
  ({ depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal, use: (async () => null) as unknown as IntegrationCallContext['use'], progress: () => {}, prove: () => {}, ...over })

function rig (answers: Answers, options: ThornodeRowOptions = {}) {
  const requests: string[] = []
  const logged: string[] = []
  const inits: Array<RequestInit | undefined> = []
  const condition = vi.fn<(id: string, words?: string) => void>()
  const row: IntegrationImplementation = createThornodeRow({ refusal, condition }, {
    now: () => NOW,
    operators: OPERATORS,
    log: (line) => { logged.push(line) },
    fetch: async (url, init) => {
      requests.push(url)
      inits.push(init)
      const answer = answers(url)
      if (answer === undefined) return new Response('not found', { status: 404 })
      if (answer instanceof Error) throw answer
      return new Response(answer.body, { status: answer.status })
    },
    ...options
  })
  const call = async (fn: string, ...args: unknown[]): Promise<unknown> => await (row[fn] as NonNullable<IntegrationImplementation[string]>)(contextOf(), ...args)
  return { row, call, requests, inits, condition, logged }
}

/** How a call ended, as the browser reads it: answered, refused on purpose (the asker reads `invalid`), or failed (`unavailable`, a read being all this node does). */
const ended = async (promise: Promise<unknown>): Promise<'answered' | 'refused' | 'failed'> =>
  await promise.then(() => 'answered' as const, (error: { refused?: boolean }) => error.refused === true ? 'refused' as const : 'failed' as const)
const declared = (fn: string, value: unknown): boolean => registry.checkResult(THORNODE_CODE, fn, value).ok
const ok: Answers = (url) => url.includes('/quote/swap') ? json(QUOTE) : url.endsWith('/inbound_addresses') ? json([VAULT]) : url.includes('/tx/status/') ? json(STATUS) : undefined

describe('THORNODE_NET_0_1 over THORNode', () => {
  it('answers each function of the module in the shape the module declares, amounts as strings', async () => {
    const { call } = rig(ok)
    const quote = await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000' })
    const vaults = await call('inboundAddresses')
    const status = await call('depositStatus', HASH)
    expect(declared('quote', quote)).toBe(true)
    expect(declared('inboundAddresses', vaults)).toBe(true)
    expect(declared('depositStatus', status)).toBe(true)
    expect(quote).toEqual({
      expectedAmountOut: '5214000',
      fees: { asset: 'ETH.ETH', affiliate: '0', outbound: '31000', liquidity: '6354', total: '37354', slippageBps: 2, totalBps: 12 },
      expiresAt: NOW + 900_000,
      inboundAddress: VAULT_ADDRESS,
      router: null,
      memo: null,
      dustThreshold: '10000',
      recommendedMinAmountIn: '26000',
      recommendedGasRate: null,
      gasRateUnits: null,
      inboundConfirmationSeconds: 600,
      outboundDelaySeconds: 0,
      totalSwapSeconds: 630
    })
    expect(vaults).toEqual([{ chain: 'BTC', address: VAULT_ADDRESS, router: null, halted: false, globalTradingPaused: false, chainTradingPaused: false, chainLpActionsPaused: false, gasRate: '3', gasRateUnits: 'satsperbyte', outboundFee: '30000', dustThreshold: '10000', agreedBy: ['First', 'Second'] }])
    expect(status).toMatchObject({ swapFinalised: true, outTxs: [{ amount: '5100000', kind: 'out' }], plannedOutTxs: [{ amount: '5100000', refund: false }] })
  })

  it('answers null for a deposit the node has not seen', async () => {
    const { call } = rig(() => ({ body: '{"message":"tx not found"}', status: 404 }))
    expect(await call('depositStatus', HASH)).toBeNull()
  })

  it('sends a quote with the pair and the amount alone, and the destination only when the request names it', async () => {
    const { call, requests } = rig(ok)
    await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000' })
    await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000', destination: DESTINATION, refundAddress: VAULT_ADDRESS })
    // The price is asked of both operators, the named quote of the first alone.
    expect(requests).toHaveLength(3)
    const [bare, , named] = requests.map((url) => new URL(url).searchParams)
    expect([...bare?.keys() ?? []].sort()).toEqual(['amount', 'from_asset', 'to_asset'])
    expect([...named?.keys() ?? []].sort()).toEqual(['amount', 'destination', 'from_asset', 'refund_address', 'to_asset'])
    expect(requests.every((url) => url.includes('/thorchain/quote/swap?'))).toBe(true)
    expect(requests[2]?.startsWith(ENDPOINT)).toBe(true)
  })

  it('refuses what is not a well formed request as a refusal before it asks, and says why in no words of the node', async () => {
    const { call, requests } = rig(ok)
    expect(await ended(call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: 'ten' }))).toBe('refused')
    expect(await ended(call('quote', { fromAsset: 'BTC.BTC', toAsset: 'BTC.BTC', amount: '10' }))).toBe('refused')
    expect(await ended(call('quote', { fromAsset: 'not an asset', toAsset: 'ETH.ETH', amount: '10' }))).toBe('refused')
    expect(await ended(call('quote', null))).toBe('refused')
    expect(await ended(call('depositStatus', 'not a hash'))).toBe('refused')
    expect(requests).toEqual([])
  })

  it('answers with a refusal when the node refuses the quote, which is not a failure of the node', async () => {
    const { call } = rig(() => json({ code: 3, message: 'swap amount too low' }, 400))
    expect(await ended(call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '1' }))).toBe('refused')
  })

  it('fails when the node cannot answer or answers what is not an answer', async () => {
    expect(await ended(rig(() => ({ body: 'busy', status: 503 })).call('inboundAddresses'))).toBe('failed')
    expect(await ended(rig(() => new Error('reset')).call('inboundAddresses'))).toBe('failed')
    expect(await ended(rig(() => json({ expected_amount_out: 5 })).call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '1' }))).toBe('failed')
  })

  it('follows no redirect', async () => {
    const redirect = rig(() => ({ body: '', status: 302 }))
    expect(await ended(redirect.call('inboundAddresses'))).toBe('failed')
    expect(redirect.requests.sort()).toEqual([`${ENDPOINT}/thorchain/inbound_addresses`, `${SECOND}/thorchain/inbound_addresses`].sort())
    expect(redirect.inits.map((init) => init?.redirect)).toEqual(['manual', 'manual'])
  })

  it('refuses a redirect the fetch reports as an opaque one', async () => {
    const opaque = rig(ok, { fetch: async () => ({ status: 0, type: 'opaqueredirect', ok: false, body: null }) as unknown as Response })
    expect(await ended(opaque.call('inboundAddresses'))).toBe('failed')
  })

  it('asks the operators the declaration names, and no server the declaration does not', () => {
    expect(THORNODE_SERVERS).toEqual(THORNODE_OPERATORS.map(({ endpoint }) => `${new URL(endpoint).hostname}:443`))
  })
})

describe('the vaults of the THORChain node, over two operators', () => {
  const OTHER = 'bc1qanothervault00000000000000000000000'
  const byOperator = (second: (url: string) => ReturnType<Answers>): Answers => (url) => url.startsWith(SECOND) ? second(url) : ok(url)

  it('names a chain\'s vault only when both operators name it, and says which operators did', async () => {
    const { call, condition } = rig(ok)
    expect(await call('inboundAddresses')).toMatchObject([{ chain: 'BTC', address: VAULT_ADDRESS, agreedBy: ['First', 'Second'] }])
    expect(condition).toHaveBeenCalledWith(VAULTS_CONDITION, undefined)
  })

  it('names no vault for a chain the operators differ on, logs what each said, and says in words of its own that they differ', async () => {
    const { call, logged, condition } = rig(byOperator((url) => url.endsWith('/inbound_addresses') ? json([{ ...VAULT, address: OTHER }]) : undefined))
    const vaults = await call('inboundAddresses')
    expect(vaults).toMatchObject([{ chain: 'BTC', address: null, router: null, agreedBy: [] }])
    expect(declared('inboundAddresses', vaults)).toBe(true)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(`First ${VAULT_ADDRESS}`)
    expect(logged[0]).toContain(`Second ${OTHER}`)
    expect(condition).toHaveBeenCalledTimes(1)
    expect(condition).toHaveBeenCalledWith(VAULTS_CONDITION, VAULTS_WORDS)
  })

  it('says its words in at most the 80 characters a condition holds, and under an id the host accepts', () => {
    expect(VAULTS_WORDS.length).toBeLessThanOrEqual(80)
    expect(VAULTS_CONDITION).toMatch(/^[a-z][a-z0-9-]{0,31}$/)
  })

  it('clears the condition when the operators agree on the chains the build pays, whatever they differ on beside them', async () => {
    const { call, condition } = rig((url) => url.endsWith('/inbound_addresses') ? json([VAULT, { ...VAULT, chain: 'DOGE', address: url.startsWith(SECOND) ? OTHER : VAULT_ADDRESS }]) : undefined)
    expect(await call('inboundAddresses')).toMatchObject([{ chain: 'BTC', agreedBy: ['First', 'Second'] }, { chain: 'DOGE', agreedBy: [] }])
    expect(condition).toHaveBeenCalledTimes(1)
    expect(condition).toHaveBeenCalledWith(VAULTS_CONDITION, undefined)
  })

  it('reports the condition at each read of the vaults and at no other call, so a quote neither sets nor clears it while the node goes on answering', async () => {
    let differ = true
    const { call, condition } = rig(byOperator((url) => url.endsWith('/inbound_addresses') && differ ? json([{ ...VAULT, address: OTHER }]) : ok(url)))
    for (let asked = 0; asked < 3; asked += 1) {
      await call('inboundAddresses')
      expect(await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000' })).toMatchObject({ expectedAmountOut: '5214000' })
      await call('depositStatus', HASH)
    }
    expect(condition.mock.calls).toEqual([[VAULTS_CONDITION, VAULTS_WORDS], [VAULTS_CONDITION, VAULTS_WORDS], [VAULTS_CONDITION, VAULTS_WORDS]])
    differ = false
    await call('inboundAddresses')
    expect(condition).toHaveBeenLastCalledWith(VAULTS_CONDITION, undefined)
  })

  it('fails while one operator does not answer, says nothing of the vaults, and logs which', async () => {
    const { call, logged, condition } = rig(byOperator(() => ({ body: 'busy', status: 503 })))
    expect(await ended(call('inboundAddresses'))).toBe('failed')
    expect(condition).not.toHaveBeenCalled()
    expect(logged.join('\n')).toContain('Second')
  })

  it('asks a quote that names a destination, and a status, of the first operator alone', async () => {
    const { call, requests } = rig(ok)
    await call('quote', { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '100000', destination: DESTINATION })
    await call('depositStatus', HASH)
    expect(requests.every((url) => url.startsWith(ENDPOINT))).toBe(true)
  })

  it('fails when the list holds one operator, for the vaults of one server are no agreement', async () => {
    const { call } = rig(ok, { operators: [{ operator: 'First', endpoint: ENDPOINT }] })
    expect(await ended(call('inboundAddresses'))).toBe('failed')
  })
})
