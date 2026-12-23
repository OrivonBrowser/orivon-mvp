// A Bitcoin block explorer on loopback, speaking the Esplora routes a Bitcoin read node needs, over plain HTTP or, given a certificate
// (`tls`, from test/support/integration-servers.ts), over HTTPS as the real name an integration declares. It answers from a
// fixed chain (one address with two coins and a short history, a transaction, fee estimates, a tip height), takes a broadcast, and
// records every request, so a spec can tell what reached it and under which name. It can be told to fail, to stand for an explorer
// that is down. Not *.test.ts, so vitest does not collect it as a suite.
import { createServer } from 'node:http'
import type { RequestListener, Server } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { Server as SecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { hexToBytes } from '@noble/hashes/utils.js'
import { Transaction } from '@scure/btc-signer'
import { serverIdentity } from './integration-servers.js'
import type { ServerIdentity } from './integration-servers.js'

/** The address the fixed chain knows: two coins, one confirmed and one in the pool. */
export const KNOWN_ADDRESS = 'bc1qesploraknownaddress000000000000000000'
export const TIP_HEIGHT = 850_000
export const CONFIRMED_COIN = { txid: 'a'.repeat(64), vout: 0, status: { confirmed: true, block_height: 849_990, block_hash: 'b'.repeat(64), block_time: 1_700_000_000 }, value: 12_345 }
export const POOL_COIN = { txid: 'c'.repeat(64), vout: 1, status: { confirmed: false }, value: 777 }
/** The confirmed transaction that paid CONFIRMED_COIN: its raw bytes in hexadecimal, and the id a broadcast is answered with. */
export const KNOWN_TX_HEX = '0200000001aa'
export const BROADCAST_TXID = 'd'.repeat(64)
/** The transaction that spends output 0 of CONFIRMED_COIN's transaction, and the block that has it; output 1 of that transaction is unspent. */
export const SPENDING_TX = { txid: 'f'.repeat(64), block_height: 849_995 }
export const FEE_ESTIMATES = { 1: 87.5, 2: 60, 3: 40.1, 6: 22, 25: 8, 144: 2, 504: 1.1 }
/** The coin transactions as the history lists them: the unconfirmed one first. */
const HISTORY = [
  { txid: POOL_COIN.txid, vin: [{ prevout: null }], vout: [{ scriptpubkey_address: KNOWN_ADDRESS, value: POOL_COIN.value }], status: POOL_COIN.status },
  { txid: CONFIRMED_COIN.txid, vin: [{ prevout: null }], vout: [{ scriptpubkey_address: KNOWN_ADDRESS, value: CONFIRMED_COIN.value }], status: CONFIRMED_COIN.status }
]

/** A confirmed coin of a wallet's address: the explorer lists it, and serves the transaction that paid it. */
export interface WalletCoin {
  readonly address: string
  readonly txid: string
  /** The raw bytes of the paying transaction, in hexadecimal. */
  readonly hex: string
  readonly sats: number
  readonly vout?: number
}

/** A confirmed transaction that spent a coin of an address: the explorer lists it in the address's history, and serves its bytes. */
export interface SpentCoin {
  readonly address: string
  readonly txid: string
  readonly hex: string
  /** Satoshis of the coin it spent. */
  readonly sats: number
}

export interface EsploraRequest {
  readonly method: string
  readonly url: string
  /** The `Host` header the explorer was asked under: the name the node used, not the address it was reached at. */
  readonly host: string
  /** What a POST carried. */
  readonly body?: string
}

export interface EsploraFixture {
  readonly port: number
  /** One entry per request, in order. */
  readonly requests: EsploraRequest[]
  /** While on, every request is answered 503: the explorer is down. */
  down: boolean
  /** How a POST /tx is answered: accepted with BROADCAST_TXID, or refused as a transaction the network rejects. */
  broadcast: 'accept' | 'refuse'
  close: () => Promise<void>
}

export async function startEsploraFixture (options: { readonly coins?: readonly WalletCoin[], readonly spent?: readonly SpentCoin[], readonly tip?: number, readonly tls?: { readonly cert: string, readonly key: string }, readonly mines?: boolean } = {}): Promise<EsploraFixture> {
  const coins = options.coins ?? []
  const spent = options.spent ?? []
  const coinStatus = { confirmed: true, block_height: 849_995, block_hash: 'b'.repeat(64), block_time: 1_700_000_000 }
  const requests: EsploraRequest[] = []
  /** With `mines`: every transaction that was broadcast, by its id, as a block at the tip has it. */
  const mined = new Map<string, string>()
  const state = { down: false, broadcast: 'accept' as 'accept' | 'refuse' }
  const tls = options.tls
  const make = (listener: RequestListener): Server | SecureServer => tls === undefined ? createServer(listener) : createSecureServer({ key: tls.key, cert: tls.cert }, listener)
  const server = make((request, response) => {
    // Over https the fixture stands for the real servers, which serve the routes under `/api`: the requests it records and answers are the routes themselves.
    const url = tls === undefined ? request.url ?? '' : (request.url ?? '').replace(/^\/api(?=\/)/, '')
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      requests.push({ method: request.method ?? '', url, host: request.headers.host ?? '', ...(body !== '' && { body }) })
      // A real explorer answers any page; whether the page's fetch asks for it is not what the specs measure.
      response.setHeader('access-control-allow-origin', '*')
      const send = (status: number, type: string, payload: string): void => { response.writeHead(status, { 'content-type': type }).end(payload) }
      const asJson = (value: unknown, status = 200): void => { send(status, 'application/json', JSON.stringify(value)) }
      if (state.down) send(503, 'text/plain', 'the explorer is down')
      else if (request.method === 'POST' && url === '/tx') {
        if (state.broadcast === 'accept' && options.mines === true) {
          const id = Transaction.fromRaw(hexToBytes(body.trim()), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true }).id
          mined.set(id, body.trim())
          send(200, 'text/plain', id)
        } else if (state.broadcast === 'accept') send(200, 'text/plain', BROADCAST_TXID)
        else send(400, 'text/plain', 'sendrawtransaction RPC error: {"code":-26,"message":"bad-txns-inputs-missingorspent"}')
      } else if (mined.has(url.split('/')[2] ?? '') && url.endsWith('/hex')) send(200, 'text/plain', mined.get(url.split('/')[2] ?? '') ?? '')
      else if (mined.has(url.split('/')[2] ?? '') && url.endsWith('/status')) asJson({ confirmed: true, block_height: TIP_HEIGHT, block_hash: 'b'.repeat(64), block_time: 1_700_000_900 })
      else if (mined.has(url.split('/')[2] ?? '') && url.includes('/outspend/')) asJson({ spent: false })
      else if (url === `/address/${KNOWN_ADDRESS}/utxo`) asJson([CONFIRMED_COIN, POOL_COIN])
      else if (url === `/address/${KNOWN_ADDRESS}/txs`) asJson(HISTORY)
      else if (coins.some((coin) => url === `/address/${coin.address}/utxo`)) asJson(coins.filter((coin) => url === `/address/${coin.address}/utxo`).map((coin) => ({ txid: coin.txid, vout: coin.vout ?? 0, status: coinStatus, value: coin.sats })))
      else if (coins.some((coin) => url === `/tx/${coin.txid}/hex`)) send(200, 'text/plain', coins.find((coin) => url === `/tx/${coin.txid}/hex`)?.hex ?? '')
      else if (coins.some((coin) => url === `/tx/${coin.txid}/status`)) asJson(coinStatus)
      else if (spent.some((spend) => url === `/address/${spend.address}/txs`)) asJson(spent.filter((spend) => url === `/address/${spend.address}/txs`).map((spend) => ({ txid: spend.txid, vin: [{ prevout: { scriptpubkey_address: spend.address, value: spend.sats } }], vout: [], status: coinStatus })))
      else if (spent.some((spend) => url === `/tx/${spend.txid}/hex`)) send(200, 'text/plain', spent.find((spend) => url === `/tx/${spend.txid}/hex`)?.hex ?? '')
      else if (spent.some((spend) => url === `/tx/${spend.txid}/status`)) asJson(coinStatus)
      else if (/^\/address\/[A-Za-z0-9]+\/(?:utxo|txs)$/.test(url)) send(200, 'application/json', '[]')
      else if (url === '/blocks/tip/height') send(200, 'text/plain', String(options.tip ?? TIP_HEIGHT))
      // mempool.space answers this route with 203 and a deprecation header.
      else if (url === '/fee-estimates') { response.setHeader('x-warning-from-mempool', 'deprecated'); asJson(FEE_ESTIMATES, 203) }
      else if (url === `/tx/${CONFIRMED_COIN.txid}/outspend/0`) asJson({ spent: true, txid: SPENDING_TX.txid, vin: 0, status: { confirmed: true, block_height: SPENDING_TX.block_height, block_hash: 'b'.repeat(64), block_time: 1_700_000_600 } })
      else if (url === `/tx/${CONFIRMED_COIN.txid}/outspend/1`) asJson({ spent: false })
      else if (url === `/tx/${CONFIRMED_COIN.txid}/hex`) send(200, 'text/plain', KNOWN_TX_HEX)
      else if (url === `/tx/${CONFIRMED_COIN.txid}/status`) asJson({ confirmed: true, block_height: CONFIRMED_COIN.status.block_height, block_hash: CONFIRMED_COIN.status.block_hash, block_time: CONFIRMED_COIN.status.block_time })
      else send(404, 'text/plain', 'not found')
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    get down () { return state.down },
    set down (value: boolean) { state.down = value },
    get broadcast () { return state.broadcast },
    set broadcast (value: 'accept' | 'refuse') { state.broadcast = value },
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

/** The names the Bitcoin node declares: its two servers, which a launch maps to loopback fixtures (`test/support/integration-servers.ts`). */
export const ESPLORA_NAMES = ['mempool.space', 'blockstream.info'] as const

export interface EsploraNames {
  /** Answers for mempool.space, the server asked first. */
  readonly first: EsploraFixture
  /** Answers for blockstream.info; the same fixture as `first` unless the caller asked for one of its own. */
  readonly second: EsploraFixture
  /** The loopback port that answers for each declared `host:port`, for a launch that reaches other fixtures as well (`ServerIdentity.env` takes the union). */
  readonly servers: Readonly<Record<string, number>>
  /** The environment of a launch whose Bitcoin node reaches the fixtures under the names it declares, over https. */
  readonly env: Record<string, string>
  readonly close: () => Promise<void>
  /** `env` for a launch that already names servers of its own: both sets of names, and both certificates trusted. */
  readonly envBeside: (alongside: Readonly<Record<string, string>>) => Record<string, string>
}

/**
 * The explorers under the names the Bitcoin node declares: each fixture is served over https with a certificate for both names, and a launch given `env` dials the
 * fixtures when the node asks mempool.space or blockstream.info. Without `separate` one fixture answers for both names, so what a spec counts is what the node asked of
 * the explorer and the second name is only the fallback it would have been; with it, each name has a fixture of its own. Given an `identity` made for these names and others, the caller owns
 * it and closes it.
 */
export async function startEsploraNames (options: { readonly coins?: readonly WalletCoin[], readonly spent?: readonly SpentCoin[], readonly tip?: number, readonly separate?: boolean, readonly identity?: ServerIdentity, readonly mines?: boolean } = {}): Promise<EsploraNames> {
  const identity = options.identity ?? serverIdentity([...ESPLORA_NAMES])
  const tls = { cert: identity.cert, key: identity.key }
  const { separate, identity: _given, ...chain } = options
  const first = await startEsploraFixture({ ...chain, tls })
  const second = separate === true ? await startEsploraFixture({ ...chain, tls }) : first
  const servers = { [`${ESPLORA_NAMES[0]}:443`]: first.port, [`${ESPLORA_NAMES[1]}:443`]: second.port }
  return {
    first,
    second,
    servers,
    env: identity.env(servers),
    envBeside: (alongside) => identity.env(servers, alongside),
    close: async () => {
      await first.close()
      if (second !== first) await second.close()
      if (options.identity === undefined) identity.close()
    }
  }
}
