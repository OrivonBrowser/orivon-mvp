// Two THORNodes on loopback, speaking the three routes the built-in THORChain node asks (a swap quote, the inbound addresses and the
// status of a deposit) over plain HTTP: the two operators whose agreement on a vault a swap needs. They price a swap by a fixed rate,
// give a memo only when the request names a destination, know one deposit, record every request, and can be told to halt a chain, to
// name another vault or router, or to be down, together or one at a time. A mock, not a devnet: it needs no Docker and is not
// opt-in. Not *.test.ts, so vitest does not collect it as a suite.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export const BTC_VAULT = 'bc1qthorchainmockvault0000000000000000000'
export const ETH_VAULT = '0x2222222222222222222222222222222222222222'
export const ETH_ROUTER = '0x3333333333333333333333333333333333333333'
/** What a swap pays out for each unit in, and the least it takes in. */
export const RATE = 52n
export const MIN_AMOUNT_IN = 26_000n
/** The deposit the mock knows, and the transaction that paid it out. */
export const KNOWN_DEPOSIT = 'AB'.repeat(32)
export const PAID_OUT_TX = 'CD'.repeat(32)
export const QUOTE_LIFETIME_SECONDS = 900

export interface ThorchainRequest {
  readonly method: string
  readonly url: string
  /** The `Host` header the node was asked under. */
  readonly host: string
}

/** One of the two operators. Its own settings add to the mock's: it is down when either says so. */
export interface ThorchainOperator {
  readonly port: number
  readonly url: string
  /** While on, this operator alone answers every request 503. */
  down: boolean
  /** While on, this operator alone reports the Bitcoin chain halted. */
  haltBitcoin: boolean
  /** The vaults and the router this operator names in place of the shared ones; `undefined` keeps them. */
  btcVault: string | undefined
  ethVault: string | undefined
  router: string | undefined
}

export interface ThorchainMock {
  /** The first operator's port, which is asked for every quote. */
  readonly port: number
  /** The two operators' origins, in the order the browser asks them (`ORIVON_TEST_THORNODE_URL` takes them joined by a comma). */
  readonly urls: readonly [string, string]
  readonly operators: readonly [ThorchainOperator, ThorchainOperator]
  /** One entry per request to either operator, in order. */
  readonly requests: ThorchainRequest[]
  /** While on, both operators answer every request 503: the node is down. */
  down: boolean
  /** While on, both operators report the Bitcoin vault's chain halted. */
  haltBitcoin: boolean
  close: () => Promise<void>
}

const vault = (chain: string, address: string, extra: object, halted: boolean): object => ({
  chain,
  pub_key: 'thorpub1mock',
  address,
  halted,
  global_trading_paused: false,
  chain_trading_paused: halted,
  chain_lp_actions_paused: false,
  ...extra
})

interface Settings { down: boolean, haltBitcoin: boolean, btcVault: string | undefined, ethVault: string | undefined, router: string | undefined }

async function startOperator (shared: { down: boolean, haltBitcoin: boolean }, requests: ThorchainRequest[]): Promise<{ operator: ThorchainOperator, server: Server }> {
  const mine: Settings = { down: false, haltBitcoin: false, btcVault: undefined, ethVault: undefined, router: undefined }
  const server: Server = createServer((request, response) => {
    const url = request.url ?? ''
    requests.push({ method: request.method ?? '', url, host: request.headers.host ?? '' })
    const send = (status: number, payload: unknown): void => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload)) }
    const parsed = new URL(url, 'http://mock.test')
    if (shared.down || mine.down) { send(503, { message: 'the node is down' }); return }
    const btcVault = mine.btcVault ?? BTC_VAULT
    const ethVault = mine.ethVault ?? ETH_VAULT
    const router = mine.router ?? ETH_ROUTER
    const halt = shared.haltBitcoin || mine.haltBitcoin
    if (parsed.pathname === '/thorchain/quote/swap') {
      const from = parsed.searchParams.get('from_asset')
      const to = parsed.searchParams.get('to_asset')
      const amount = /^\d{1,18}$/.test(parsed.searchParams.get('amount') ?? '') ? BigInt(parsed.searchParams.get('amount') ?? '0') : 0n
      const destination = parsed.searchParams.get('destination')
      const bitcoinToEther = from === 'BTC.BTC' && to === 'ETH.ETH'
      if (!bitcoinToEther && !(from === 'ETH.ETH' && to === 'BTC.BTC')) { send(400, { code: 3, message: 'the pair is not offered', details: [] }); return }
      if (amount < MIN_AMOUNT_IN) { send(400, { code: 3, message: 'the amount is too low', details: [] }); return }
      const out = amount * RATE
      const fee = out / 100n
      send(200, {
        inbound_address: bitcoinToEther ? btcVault : ethVault,
        ...(bitcoinToEther ? {} : { router }),
        inbound_confirmation_blocks: 1,
        inbound_confirmation_seconds: 600,
        outbound_delay_seconds: 24,
        fees: { asset: to, affiliate: '0', outbound: String(fee / 2n), liquidity: String(fee / 2n), total: String(fee), slippage_bps: 2, total_bps: 100 },
        expiry: Math.floor(Date.now() / 1000) + QUOTE_LIFETIME_SECONDS,
        warning: 'Do not cache this response. Do not send funds after the quote expiry.',
        dust_threshold: '10000',
        recommended_min_amount_in: String(MIN_AMOUNT_IN),
        recommended_gas_rate: '3',
        gas_rate_units: bitcoinToEther ? 'satsperbyte' : 'gwei',
        ...(destination === null ? {} : { memo: `=:${to}:${destination}:${String(out - fee)}` }),
        expected_amount_out: String(out - fee),
        total_swap_seconds: 630
      })
    } else if (parsed.pathname === '/thorchain/inbound_addresses') {
      send(200, [
        vault('BTC', btcVault, { gas_rate: '3', gas_rate_units: 'satsperbyte', outbound_fee: '30000', dust_threshold: '10000' }, halt),
        vault('ETH', ethVault, { router, gas_rate: '12', gas_rate_units: 'gwei', outbound_fee: '51000', dust_threshold: '0' }, false)
      ])
    } else if (parsed.pathname === `/thorchain/tx/status/${KNOWN_DEPOSIT}`) {
      send(200, {
        tx: { id: KNOWN_DEPOSIT, chain: 'BTC', coins: [{ asset: 'BTC.BTC', amount: '100000' }] },
        planned_out_txs: [{ chain: 'ETH', to_address: '1111111111111111111111111111111111111111', coin: { asset: 'ETH.ETH', amount: '5100000' }, refund: false }],
        out_txs: [{ id: PAID_OUT_TX, chain: 'ETH', to_address: '0x1111111111111111111111111111111111111111', coins: [{ asset: 'ETH.ETH', amount: '5100000' }], memo: `OUT:${KNOWN_DEPOSIT}` }],
        stages: { inbound_observed: { completed: true }, inbound_finalised: { completed: true }, swap_status: { pending: false }, swap_finalised: { completed: true }, outbound_signed: { completed: true } }
      })
    } else send(404, { message: 'not found' })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = (server.address() as AddressInfo).port
  const operator: ThorchainOperator = {
    port,
    url: `http://127.0.0.1:${String(port)}`,
    get down () { return mine.down },
    set down (value: boolean) { mine.down = value },
    get haltBitcoin () { return mine.haltBitcoin },
    set haltBitcoin (value: boolean) { mine.haltBitcoin = value },
    get btcVault () { return mine.btcVault },
    set btcVault (value: string | undefined) { mine.btcVault = value },
    get ethVault () { return mine.ethVault },
    set ethVault (value: string | undefined) { mine.ethVault = value },
    get router () { return mine.router },
    set router (value: string | undefined) { mine.router = value }
  }
  return { operator, server }
}

export async function startThorchainMock (): Promise<ThorchainMock> {
  const requests: ThorchainRequest[] = []
  const shared = { down: false, haltBitcoin: false }
  const [first, second] = await Promise.all([startOperator(shared, requests), startOperator(shared, requests)])
  return {
    port: first.operator.port,
    urls: [first.operator.url, second.operator.url],
    operators: [first.operator, second.operator],
    requests,
    get down () { return shared.down },
    set down (value: boolean) { shared.down = value },
    get haltBitcoin () { return shared.haltBitcoin },
    set haltBitcoin (value: boolean) { shared.haltBitcoin = value },
    close: async () => { await Promise.all([first.server, second.server].map(async (server) => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) })) }
  }
}
