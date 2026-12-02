// Bundled against the shim by ./e2e-https-server.test.ts into the fixture app's
// page script: an ordinary Node app that serves HTTPS with `https.createServer`
// and a raw TLS echo with `tls.createServer`, each on a loopback port the app
// was granted, under a certificate and key the spec made for the run and put on
// `globalThis.httpsServerSetup`. The handler records what the connection it was
// handed established, so the spec can compare it with what its own client sent.

import https from 'https'
import tls from 'tls'

export interface HttpsServerSetup { readonly port: number, readonly rawPort: number, readonly cert: string, readonly key: string }

export interface HttpsServerSeen {
  readonly method: string | undefined
  readonly url: string | undefined
  readonly body: string
  readonly encrypted: boolean | undefined
  readonly alpnProtocol: string | false | undefined
  readonly servername: string | false | undefined
  readonly remotePort: number | undefined
}

export interface HttpsServerStartResult {
  readonly listening?: boolean
  readonly address?: unknown
  readonly rawListening?: boolean
  readonly error?: string
}

export interface HttpsServerRefusal { readonly api: string, readonly name: string, readonly message: string }

const seen: HttpsServerSeen[] = []
let web: https.Server | undefined
let raw: tls.Server | undefined
const rawSockets = new Set<tls.TLSSocket>()

function setup (): HttpsServerSetup {
  return (globalThis as unknown as { httpsServerSetup: HttpsServerSetup }).httpsServerSetup
}

async function listening (server: https.Server | tls.Server, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
}

async function start (): Promise<HttpsServerStartResult> {
  const { port, rawPort, cert, key } = setup()
  const created = https.createServer({ cert, key, ALPNProtocols: ['http/1.1'] }, (req, res) => {
    const parts: Uint8Array[] = []
    req.on('data', (chunk: Uint8Array) => { parts.push(chunk) })
    req.on('end', () => {
      const socket = req.socket as tls.TLSSocket
      const body = parts.map((part) => new TextDecoder().decode(part)).join('')
      const entry: HttpsServerSeen = {
        method: req.method,
        url: req.url,
        body,
        encrypted: (socket as unknown as { encrypted?: boolean }).encrypted,
        alpnProtocol: socket.alpnProtocol ?? undefined,
        servername: socket.servername ?? undefined,
        remotePort: socket.remotePort
      }
      seen.push(entry)
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('X-Served-By', 'orivon-shim')
      res.end(JSON.stringify(entry))
    })
  })
  web = created
  await listening(created, port)

  const echo = tls.createServer({ cert, key }, (socket) => {
    rawSockets.add(socket)
    socket.once('close', () => { rawSockets.delete(socket) })
    socket.on('error', () => {})
    let line = ''
    socket.on('data', (chunk: Uint8Array) => {
      line += new TextDecoder().decode(chunk)
      const end = line.indexOf('\n')
      if (end === -1) return
      const text = line.slice(0, end).toUpperCase()
      line = line.slice(end + 1)
      socket.write(`${text}|encrypted=${String((socket as unknown as { encrypted?: boolean }).encrypted)}|servername=${String(socket.servername)}\n`)
    })
  })
  raw = echo
  await listening(echo, rawPort)
  return { listening: created.listening, address: created.address(), rawListening: echo.listening }
}

/** The options a server refuses by name where it is built, each with a value of the kind a Node app passes. */
const REFUSED_OPTIONS: ReadonlyArray<readonly [string, unknown]> = [
  ['SNICallback', (_name: string, done: (error: Error | null) => void) => { done(null) }],
  ['ALPNCallback', () => 'http/1.1'],
  ['secureContext', {}],
  ['sessionTimeout', 300],
  ['ticketKeys', new Uint8Array(48)]
]

/** The server methods that refuse by name when called. */
const REFUSED_METHODS = ['addContext', 'setSecureContext', 'setTicketKeys', 'getTicketKeys'] as const

/** What each refused option or method says when an app uses it: the named refusal, thrown where the server is built or the method is called. */
function refusals (): HttpsServerRefusal[] {
  const { cert, key } = setup()
  const builders: ReadonlyArray<readonly [string, (options: Record<string, unknown>) => object]> = [
    ['https', (options) => https.createServer({ cert, key, ...options } as https.ServerOptions)],
    ['tls', (options) => tls.createServer({ cert, key, ...options })]
  ]
  const attempts: Array<[string, () => unknown]> = []
  for (const [owner, build] of builders) {
    for (const [option, value] of REFUSED_OPTIONS) attempts.push([`${owner}.createServer ${option}`, () => build({ [option]: value })])
    for (const method of REFUSED_METHODS) attempts.push([`${owner}.Server#${method}`, () => { (build({}) as unknown as Record<string, (...args: unknown[]) => unknown>)[method]?.('other.test', {}) }])
  }
  return attempts.map(([api, attempt]) => {
    try {
      attempt()
      return { api, name: 'none', message: 'it did not throw' }
    } catch (error) {
      return { api, name: (error as Error).name, message: (error as Error).message }
    }
  })
}

async function stop (): Promise<{ closed: boolean, listening: boolean, rawListening: boolean }> {
  const current = web
  const echo = raw
  if (current === undefined || echo === undefined) return { closed: false, listening: false, rawListening: false }
  current.closeAllConnections()
  for (const socket of rawSockets) socket.destroy()
  await Promise.all([
    new Promise<void>((resolve) => { current.close(() => { resolve() }) }),
    new Promise<void>((resolve) => { echo.close(() => { resolve() }) })
  ])
  return { closed: true, listening: current.listening, rawListening: echo.listening }
}

;(globalThis as unknown as { httpsServerE2e: unknown }).httpsServerE2e = {
  start: async () => { try { return await start() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } },
  refusals,
  seen: () => seen,
  stop
}
