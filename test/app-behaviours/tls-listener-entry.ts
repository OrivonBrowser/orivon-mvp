// Bundled by ./e2e-app-tls-listener.test.ts into a fixture page's script: what a program that serves TLS to others does
// through the raw `orivon.net.listenSecure`. It opens a listener with the options the test passes in, reads each
// connection the broker hands it, records what that connection's handshake established, and answers the plaintext it
// read. The test calls these functions from outside the page and reads what each connection reported; a connection the
// broker refused at the handshake is not in `seen`, which is what the test asserts.

export interface Seen {
  readonly authorized: boolean
  readonly authorizationError?: string
  readonly alpnProtocol: string | false
  readonly servername: string | false
  /** The client certificate's CN, or null when none was presented. */
  readonly peerCommonName: string | null
  /** What the client sent, as text. */
  readonly received: string
}

export type Listened =
  | { readonly ok: true, readonly id: number, readonly port: number, readonly address: string }
  | { readonly ok: false, readonly code?: string, readonly message: string }

interface Handshake {
  readonly authorized: boolean
  readonly authorizationError?: string
  readonly alpnProtocol: string | false
  readonly servername: string | false
  readonly peerCertificate: { readonly subject: Readonly<Record<string, string | readonly string[]>> } | null
}

interface AcceptedSocket extends Handshake {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  close: () => Promise<void>
}

interface SecureServer {
  readonly localAddress: string
  readonly localPort: number
  readonly connections: ReadableStream<AcceptedSocket>
  close: () => Promise<void>
}

/** The options the test passes: `orivon.net.listenSecure`'s own, with a PKCS#12 bundle as a byte array, which a page call can carry. */
export type ListenOptions = Record<string, unknown> & { readonly pfx?: readonly number[] }

const listeners = new Map<number, { readonly server: SecureServer, readonly seen: Seen[] }>()
let nextId = 1

const orivon = (): { net: { listenSecure: (options: Record<string, unknown>) => Promise<SecureServer> } } =>
  (globalThis as unknown as { orivon: { net: { listenSecure: (options: Record<string, unknown>) => Promise<SecureServer> } } }).orivon

function commonName (handshake: Handshake): string | null {
  const name = handshake.peerCertificate?.subject['CN']
  return typeof name === 'string' ? name : null
}

/** Reads one chunk, answers `answer: <it>` and ends the connection, recording the handshake first. */
async function serve (socket: AcceptedSocket, seen: Seen[]): Promise<void> {
  const reader = socket.readable.getReader()
  const { value } = await reader.read()
  const received = value === undefined ? '' : new TextDecoder().decode(value)
  seen.push({
    authorized: socket.authorized,
    ...(socket.authorizationError === undefined ? {} : { authorizationError: socket.authorizationError }),
    alpnProtocol: socket.alpnProtocol,
    servername: socket.servername,
    peerCommonName: commonName(socket),
    received
  })
  const writer = socket.writable.getWriter()
  await writer.write(new TextEncoder().encode(`answer: ${received}`))
  await writer.close()
  await socket.close()
}

/** Opens a listener and serves every connection it hands over; one that cannot be served is dropped without ending the loop. */
async function listen (options: ListenOptions): Promise<Listened> {
  try {
    const { pfx, ...rest } = options
    const server = await orivon().net.listenSecure({ ...rest, ...(pfx === undefined ? {} : { pfx: new Uint8Array(pfx) }) })
    const id = nextId++
    const seen: Seen[] = []
    listeners.set(id, { server, seen })
    void (async () => {
      const reader = server.connections.getReader()
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
        if (done || value === undefined) return
        void serve(value, seen).catch(() => {})
      }
    })()
    return { ok: true, id, port: server.localPort, address: server.localAddress }
  } catch (error) {
    const { code, message } = error as { code?: string, message?: string }
    return { ok: false, ...(code === undefined ? {} : { code }), message: String(message ?? error) }
  }
}

/** What each connection `id` accepted reported, in the order they arrived. */
function seen (id: number): readonly Seen[] {
  return listeners.get(id)?.seen ?? []
}

async function close (id: number): Promise<void> {
  const entry = listeners.get(id)
  if (entry !== undefined) await entry.server.close()
}

;(globalThis as unknown as { tlsListenerE2e: unknown }).tlsListenerE2e = { listen, seen, close }
