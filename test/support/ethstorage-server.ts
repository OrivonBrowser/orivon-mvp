// A stand-in for EthStorage's JSON-RPC server (`rpc.mainnet.ethstorage.io:9545`), over https on this machine: it answers `readChunk` with a piece
// recorded from mainnet, so the page's own check against the hash Ethereum holds (the KZG commitment, in the page's worker) passes for it and for
// nothing else. The shell reaches it by its real name, which the launch maps to loopback (`ETHSTORAGE_LAUNCH`); the certificate is one the
// shell's own sockets trust through `NODE_EXTRA_CA_CERTS`.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RECORDED, pieceBytes } from '../../src/protocols/web3/ethstorage/tests/recorded-pieces.js'
import { readChunkAnswer, rpcResult } from '../../src/protocols/web3/ethstorage/tests/ethstorage-fixtures.js'
import { selfSigned } from './self-signed.js'

export const ETHSTORAGE_NAME = 'rpc.mainnet.ethstorage.io'
export const ETHSTORAGE_PORT = 9545
/** The piece the stand-in serves, and the file of the directory that keeps it. */
export const STORED_FILE = RECORDED['index.html']
/** The title of the stored page, which is what a tab shows once it has loaded the file and never what the page that says EthStorage files are off shows. */
export const STORED_TITLE = /<title>([^<]*)<\/title>/.exec(new TextDecoder().decode(pieceBytes(STORED_FILE)))?.[1] ?? ''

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
  const dir = mkdtempSync(join(tmpdir(), 'orivon-ethstorage-tls-'))
  const tls = selfSigned(dir, [ETHSTORAGE_NAME])
  const certFile = join(dir, 'ethstorage-ca.pem')
  writeFileSync(certFile, tls.cert)
  const asked: string[] = []
  const seen: string[] = []
  const server: Server = createServer({ key: tls.key, cert: tls.cert }, (request, response) => {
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
    server.once('error', (error: NodeJS.ErrnoException) => { reject(new Error(error.code === 'EADDRINUSE' ? `port ${String(ETHSTORAGE_PORT)} is in use: the shell dials EthStorage's server on its own port, so no other process may hold it` : String(error))) })
    server.listen(ETHSTORAGE_PORT, '127.0.0.1', resolve)
  })
  return {
    asked,
    seen,
    launch: {
      env: { NODE_EXTRA_CA_CERTS: certFile, ORIVON_TEST_INTEGRATION_LOOPBACK: '1' },
      args: [`--host-resolver-rules=MAP ${ETHSTORAGE_NAME} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`]
    },
    close: async () => {
      await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
