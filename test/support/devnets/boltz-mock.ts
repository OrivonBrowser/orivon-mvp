// A Boltz API on loopback, speaking the three routes the built-in Boltz node asks (the submarine pair, the making of a swap and a
// swap's status) over plain HTTP. It answers a swap that is well formed and nothing more: what the person checks of a swap is
// proven in the unit tests of the facilitator, not here. It records every request with its body, can refuse swaps, and can be told
// to be down. A mock, not a devnet: it needs no Docker and is not opt-in. Given a certificate (`tls`, from test/support/integration-servers.ts) it speaks
// HTTPS, as the real name an integration declares. Not *.test.ts, so vitest does not collect it as a suite.
import { createServer } from 'node:http'
import type { RequestListener, Server } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { Server as SecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'

export const PAIR_HASH = 'cd'.repeat(32)
export const CLAIM_KEY = `02${'11'.repeat(32)}`
export const SWAP_ADDRESS = `bc1p${'q'.repeat(58)}`
/** The swap the mock knows when asked its status. */
export const KNOWN_SWAP = 'KnownSwap01'
export const MIN_SATS = 1_000
export const MAX_SATS = 25_000_000
export const FEE_PERCENT = 0.1
export const MINER_FEE = 462

export interface BoltzRequest {
  readonly method: string
  readonly url: string
  /** The `Host` header the service was asked under. */
  readonly host: string
  readonly body: string
}

export interface BoltzMock {
  readonly port: number
  /** One entry per request, in order. */
  readonly requests: BoltzRequest[]
  /** While on, every request is answered 503: the service is down. */
  down: boolean
  /** While on, the making of a swap is answered 400, as the service does for a request it will not take. */
  refuseSwaps: boolean
  close: () => Promise<void>
}

export async function startBoltzMock (options: { readonly tls?: { readonly cert: string, readonly key: string } } = {}): Promise<BoltzMock> {
  const requests: BoltzRequest[] = []
  const state = { down: false, refuseSwaps: false, made: 0 }
  const tls = options.tls
  const make = (listener: RequestListener): Server | SecureServer => tls === undefined ? createServer(listener) : createSecureServer({ key: tls.key, cert: tls.cert }, listener)
  const server = make((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const url = request.url ?? ''
      const body = Buffer.concat(chunks).toString('utf8')
      requests.push({ method: request.method ?? '', url, host: request.headers.host ?? '', body })
      const send = (status: number, payload: unknown): void => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload)) }
      if (state.down) { send(503, { error: 'the service is down' }); return }
      if (url === '/v2/swap/submarine' && request.method === 'GET') {
        send(200, { BTC: { BTC: { hash: PAIR_HASH, rate: 1, limits: { maximal: MAX_SATS, minimal: MIN_SATS, maximalZeroConf: 0 }, fees: { percentage: FEE_PERCENT, minerFees: MINER_FEE } } } })
      } else if (url === '/v2/swap/submarine' && request.method === 'POST') {
        let asked: Record<string, unknown> = {}
        try { asked = JSON.parse(body) as Record<string, unknown> } catch { send(400, { error: 'not JSON' }); return }
        if (state.refuseSwaps || asked['pairHash'] !== PAIR_HASH) { send(400, { error: 'the swap is refused' }); return }
        state.made += 1
        send(201, {
          id: `Swap${String(state.made).padStart(6, '0')}`,
          bip21: `bitcoin:${SWAP_ADDRESS}?amount=0.00102&label=Send%20to%20BTC%20lightning`,
          address: SWAP_ADDRESS,
          swapTree: { claimLeaf: { version: 192, output: `a914${'00'.repeat(20)}88` }, refundLeaf: { version: 192, output: `20${'00'.repeat(32)}ad` } },
          claimPublicKey: CLAIM_KEY,
          timeoutBlockHeight: 900_144,
          acceptZeroConf: false,
          expectedAmount: 102_000
        })
      } else if (url === `/v2/swap/${KNOWN_SWAP}` && request.method === 'GET') {
        send(200, { status: 'swap.created' })
      } else send(404, { error: 'not found' })
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    get down () { return state.down },
    set down (value: boolean) { state.down = value },
    get refuseSwaps () { return state.refuseSwaps },
    set refuseSwaps (value: boolean) { state.refuseSwaps = value },
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}
