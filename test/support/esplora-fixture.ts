// A Bitcoin block explorer on loopback, speaking the few Esplora routes a Bitcoin read node needs, over plain HTTP. It answers from a
// fixed chain (one address with two coins, a tip height) and records every request, so a spec can tell what reached it and under
// which name. Not *.test.ts, so vitest does not collect it as a suite.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** The address the fixed chain knows: two coins, one confirmed and one in the pool. */
export const KNOWN_ADDRESS = 'bc1qesploraknownaddress000000000000000000'
export const TIP_HEIGHT = 850_000
export const CONFIRMED_COIN = { txid: 'a'.repeat(64), vout: 0, status: { confirmed: true, block_height: 849_990, block_hash: 'b'.repeat(64), block_time: 1_700_000_000 }, value: 12_345 }
export const POOL_COIN = { txid: 'c'.repeat(64), vout: 1, status: { confirmed: false }, value: 777 }

export interface EsploraRequest {
  readonly method: string
  readonly url: string
  /** The `Host` header the explorer was asked under: the name the node used, not the address it was reached at. */
  readonly host: string
}

export interface EsploraFixture {
  readonly port: number
  /** One entry per request, in order. */
  readonly requests: EsploraRequest[]
  close: () => Promise<void>
}

export async function startEsploraFixture (): Promise<EsploraFixture> {
  const requests: EsploraRequest[] = []
  const server: Server = createServer((request, response) => {
    const url = request.url ?? ''
    requests.push({ method: request.method ?? '', url, host: request.headers.host ?? '' })
    // A real explorer answers any page; whether the page's fetch asks for it is not what the specs measure.
    response.setHeader('access-control-allow-origin', '*')
    if (url === `/address/${KNOWN_ADDRESS}/utxo`) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify([CONFIRMED_COIN, POOL_COIN]))
    } else if (/^\/address\/[A-Za-z0-9]+\/utxo$/.test(url)) {
      response.writeHead(200, { 'content-type': 'application/json' }).end('[]')
    } else if (url === '/blocks/tip/height') {
      response.writeHead(200, { 'content-type': 'text/plain' }).end(String(TIP_HEIGHT))
    } else {
      response.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
    }
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    requests,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}
