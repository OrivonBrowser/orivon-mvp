// A THORNode on loopback, speaking the three routes the built-in THORChain node asks (a swap quote, the inbound addresses and the
// status of a deposit) over plain HTTP. It prices a swap by a fixed rate, gives a memo only when the request names a destination,
// knows one deposit, records every request, and can be told to halt a chain or to be down. A mock, not a devnet: it needs no
// Docker and is not opt-in. Not *.test.ts, so vitest does not collect it as a suite.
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

export interface ThorchainMock {
  readonly port: number
  /** One entry per request, in order. */
  readonly requests: ThorchainRequest[]
  /** While on, every request is answered 503: the node is down. */
  down: boolean
  /** While on, the Bitcoin vault reports its chain halted. */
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

export async function startThorchainMock (): Promise<ThorchainMock> {
  const requests: ThorchainRequest[] = []
  const state = { down: false, haltBitcoin: false }
  const server: Server = createServer((request, response) => {
    const url = request.url ?? ''
    requests.push({ method: request.method ?? '', url, host: request.headers.host ?? '' })
    const send = (status: number, payload: unknown): void => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload)) }
    const parsed = new URL(url, 'http://mock.test')
    if (state.down) { send(503, { message: 'the node is down' }); return }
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
        inbound_address: bitcoinToEther ? BTC_VAULT : ETH_VAULT,
        ...(bitcoinToEther ? {} : { router: ETH_ROUTER }),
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
        vault('BTC', BTC_VAULT, { gas_rate: '3', gas_rate_units: 'satsperbyte', outbound_fee: '30000', dust_threshold: '10000' }, state.haltBitcoin),
        vault('ETH', ETH_VAULT, { router: ETH_ROUTER, gas_rate: '12', gas_rate_units: 'gwei', outbound_fee: '51000', dust_threshold: '0' }, false)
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
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    get down () { return state.down },
    set down (value: boolean) { state.down = value },
    get haltBitcoin () { return state.haltBitcoin },
    set haltBitcoin (value: boolean) { state.haltBitcoin = value },
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}
