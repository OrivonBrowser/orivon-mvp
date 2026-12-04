// A stand-in for EthStorage's JSON-RPC server (`rpc.mainnet.ethstorage.io:9545`), over https on this machine: it answers `readChunk` with a piece
// recorded from mainnet, so the page's own check against the hash Ethereum holds (the KZG commitment, in the page's worker) passes for it and for
// nothing else. The shell reaches it by its real name through the integration test seam (`ORIVON_TEST_INTEGRATION_SERVERS`, test/support/integration-servers.ts),
// which maps a `host:port` an `https.connect` pattern of the integration names to the port it listens on; the certificate is one the shell's own sockets trust
// through `NODE_EXTRA_CA_CERTS`. The web3:// package holds no such pattern while its EthStorage files are off, so no spec starts this server today; the chain
// fixture reads `STORED_FILE` from here.
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { RECORDED, pieceBytes } from '../../src/packages/web3/client/ethstorage/tests/recorded-pieces.js'
import { readChunkAnswer, rpcResult } from '../../src/packages/web3/client/ethstorage/tests/ethstorage-fixtures.js'
import { serverIdentity } from './integration-servers.js'

export const ETHSTORAGE_NAME = 'rpc.mainnet.ethstorage.io'
export const ETHSTORAGE_PORT = 9545
/** The piece the stand-in serves, and the file of the directory that keeps it. */
export const STORED_FILE = RECORDED['index.html']

export interface EthStorageServer {
  /** The pieces asked of it, in order: `<file>#<chunk>`. */
  readonly asked: readonly string[]
  /** Every connection that reached it and every handshake that failed, for saying what went wrong when nothing was asked. */
  readonly seen: readonly string[]
  /** The launch's environment and arguments that let the shell reach it by name and trust its certificate. */
  readonly launch: { readonly env: Record<string, string>, readonly args: readonly string[] }
  close: () => Promise<void>
}

export async function startEthStorageServer (): Promise<EthStorageServer> {
  const identity = serverIdentity([ETHSTORAGE_NAME])
  const asked: string[] = []
  const seen: string[] = []
  const server: Server = createServer({ key: identity.key, cert: identity.cert }, (request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      const call = (JSON.parse(Buffer.concat(chunks).toString()) as { params: [{ data: string }] }).params[0]
      // readChunk(bytes name, uint256 chunk): two head words, then the name's length and its bytes.
      const args = call.data.slice(10)
      const chunk = Number(BigInt(`0x${args.slice(64, 128)}`))
      const length = Number(BigInt(`0x${args.slice(128, 192)}`))
      const name = Buffer.from(args.slice(192, 192 + length * 2), 'hex').toString()
      asked.push(`${name}#${String(chunk)}`)
      const served = name === STORED_FILE.name && chunk === STORED_FILE.chunk
      response.writeHead(200, { 'content-type': 'application/json' }).end(rpcResult(readChunkAnswer(served ? pieceBytes(STORED_FILE) : new Uint8Array(0), served)))
    })
  })
  server.on('secureConnection', () => { seen.push('handshake ok') })
  server.on('tlsClientError', (error) => { seen.push(`handshake failed: ${error.message}`) })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = (server.address() as AddressInfo).port
  return {
    asked,
    seen,
    launch: { env: identity.env({ [`${ETHSTORAGE_NAME}:${String(ETHSTORAGE_PORT)}`]: port }), args: [] },
    close: async () => {
      await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
      identity.close()
    }
  }
}
