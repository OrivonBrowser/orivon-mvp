// Bundled against the shim by ./e2e-node-async-local-servers.test.ts into the fixture app's page script: an HTTP/2 server and
// client of the app's own on loopback ports, in the clear and over TLS under a self-signed certificate the spec made for the
// run. Streams carry headers, status and bodies both ways, several streams share one session, a body of 200 KiB arrives whole,
// and sessions and servers close. Node 24 gives the same answers to the same file.
import { connect, createSecureServer, createServer } from 'http2'
import type { ClientHttp2Session, Http2Server, Http2ServerRequest, Http2ServerResponse, ServerHttp2Stream } from 'http2'
import type { IncomingHttpHeaders } from 'http2'

const WAIT_MS = 30_000
const BIG = 200 * 1024

export interface Http2Setup { readonly plainPort: number, readonly securePort: number, readonly cert: string, readonly key: string }

export interface Http2Results {
  readonly plain?: unknown
  readonly secure?: unknown
  readonly error?: string
}

async function within<T> (what: string, step: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error(`timed out: ${what}`)) }, WAIT_MS) })
  try { return await Promise.race([step, late]) } finally { clearTimeout(timer) }
}

interface Reply { readonly status: unknown, readonly seen: unknown, readonly length: number, readonly text: string }

async function ask (session: ClientHttp2Session, path: string, body?: string): Promise<Reply> {
  return await within(path, new Promise((resolve, reject) => {
    const request = session.request({ ':path': path, ':method': body === undefined ? 'GET' : 'POST', 'x-asked': 'yes' })
    let headers: IncomingHttpHeaders = {}
    let text = ''
    request.setEncoding('utf8')
    request.on('response', (got) => { headers = got })
    request.on('data', (chunk: string) => { text += chunk })
    request.on('end', () => { resolve({ status: headers[':status'], seen: headers['x-served'], length: text.length, text: text.slice(0, 64) }) })
    request.on('error', reject)
    request.end(body)
  }))
}

const listen = async (server: Http2Server, port: number): Promise<void> => {
  await within('listen', new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  }))
}

const closed = async (what: { close: (done: () => void) => unknown }, name: string): Promise<string> => await within(`close ${name}`, new Promise((resolve) => { what.close(() => { resolve('closed') }) }))

async function plain (setup: Http2Setup): Promise<unknown> {
  const server = createServer()
  let sessions = 0
  server.on('session', () => { sessions += 1 })
  server.on('stream', (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
    let body = ''
    stream.setEncoding('utf8')
    stream.on('data', (chunk: string) => { body += chunk })
    stream.on('end', () => {
      stream.respond({ ':status': headers[':path'] === '/missing' ? 404 : 200, 'x-served': `${String(headers[':method'])} ${String(headers['x-asked'])}` })
      stream.end(headers[':path'] === '/big' ? 'b'.repeat(BIG) : `${String(headers[':path'])} ${body.length > 100 ? body.length : body}`)
    })
  })
  await listen(server, setup.plainPort)
  const session = connect(`http://127.0.0.1:${setup.plainPort}`)
  await within('session', new Promise<void>((resolve, reject) => { session.once('connect', () => { resolve() }); session.once('error', reject) }))
  const together = await Promise.all([ask(session, '/one'), ask(session, '/two', 'posted body'), ask(session, '/missing')])
  const big = await ask(session, '/big')
  const upload = await ask(session, '/upload', 'u'.repeat(BIG))
  const port = (server.address() as { port: number }).port
  const sessionClosed = await closed(session, 'session')
  const serverClosed = await closed(server, 'server')
  return { sessions, port: port === setup.plainPort, together, big: { status: big.status, length: big.length }, upload: upload.text, sessionClosed, sessionDestroyed: session.destroyed, serverClosed }
}

async function secure (setup: Http2Setup): Promise<unknown> {
  const server = createSecureServer({ cert: setup.cert, key: setup.key }, (request: Http2ServerRequest, response: Http2ServerResponse) => {
    response.writeHead(201, { 'x-served': `${request.method} ${request.httpVersion}` })
    response.end(`secure ${request.url} ${request.scheme}`)
  })
  await listen(server, setup.securePort)
  const session = connect(`https://127.0.0.1:${setup.securePort}`, { ca: setup.cert, servername: 'localhost' })
  await within('session', new Promise<void>((resolve, reject) => { session.once('connect', () => { resolve() }); session.once('error', reject) }))
  const reply = await ask(session, '/over-tls')
  const facts = { alpnProtocol: session.alpnProtocol, encrypted: session.encrypted }
  const sessionClosed = await closed(session, 'session')
  const serverClosed = await closed(server, 'server')
  return { reply, ...facts, sessionClosed, serverClosed }
}

async function run (setup: Http2Setup): Promise<Http2Results> {
  const step = async (body: () => Promise<unknown>): Promise<unknown> => await body().catch((error: unknown) => ({ error: String((error as Error)?.stack ?? error) }))
  return { plain: await step(async () => await plain(setup)), secure: await step(async () => await secure(setup)) }
}

;(globalThis as unknown as { http2ServerE2e: unknown }).http2ServerE2e = { run }
