// The file a `worker_threads` Worker of ./local-socket-entry.ts runs: as a client of the page's local socket server, or as a
// server of its own that the page connects to.
import { connect, createServer } from 'net'
import { parentPort, workerData } from 'worker_threads'

const { role, path, large } = workerData as { role: 'client' | 'server', path: string, large: number }

if (role === 'client') {
  let got = ''
  const client = connect({ path })
  client.setEncoding('utf8')
  client.on('data', (chunk) => { got += String(chunk) })
  client.on('end', () => { parentPort?.postMessage({ kind: 'answered', head: got.slice(0, got.indexOf('|')), length: got.length - got.indexOf('|') - 1, tail: got.slice(-4) }) })
  client.on('error', (error) => { parentPort?.postMessage({ kind: 'failed', error: String(error) }) })
  client.end('t'.repeat(large))
} else {
  const server = createServer({ allowHalfOpen: true }, (accepted) => {
    let got = ''
    accepted.setEncoding('utf8')
    accepted.on('data', (chunk) => { got += String(chunk) })
    accepted.on('end', () => {
      accepted.end(`thread got ${got.length} chars|${'s'.repeat(large)}`)
      parentPort?.postMessage({ kind: 'served', length: got.length, tail: got.slice(-4) })
    })
  })
  server.listen(path, () => { parentPort?.postMessage({ kind: 'listening', address: server.address() }) })
  parentPort?.on('message', () => { server.close(); parentPort?.close() })
}
