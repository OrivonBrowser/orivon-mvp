// Bundled by ./e2e-app-listener-burst.test.ts into a fixture page's script: a server that answers each connection it is
// handed with the bytes that connection sent, then ends it. `kept` listeners are opened and never read.

interface Socket {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  close: () => Promise<void>
}

interface Server {
  readonly localPort: number
  readonly connections: ReadableStream<Socket>
  close: () => Promise<void>
}

type Listen = (options: Record<string, unknown>) => Promise<Server>

const net = (): { listen: Listen, listenSecure: Listen } =>
  (globalThis as unknown as { orivon: { net: { listen: Listen, listenSecure: Listen } } }).orivon.net

const listeners = new Map<number, { readonly server: Server, served: number }>()

async function serve (socket: Socket, entry: { served: number }): Promise<void> {
  const { value } = await socket.readable.getReader().read()
  const writer = socket.writable.getWriter()
  await writer.write(value ?? new Uint8Array())
  await writer.close()
  entry.served += 1
  await socket.close()
}

/** Opens a listener, a TLS one when `tls` holds its credentials, and reads it unless `kept`. Answers its port. */
async function listen (tls: { readonly cert: string, readonly key: string } | null, kept: boolean): Promise<number> {
  const server = tls === null ? await net().listen({ port: 0 }) : await net().listenSecure({ port: 0, ...tls })
  const entry = { server, served: 0 }
  listeners.set(server.localPort, entry)
  if (!kept) {
    void (async () => {
      const reader = server.connections.getReader()
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
        if (done || value === undefined) return
        void serve(value, entry).catch(() => {})
      }
    })()
  }
  return server.localPort
}

const served = (port: number): number => listeners.get(port)?.served ?? 0

async function close (port: number): Promise<void> {
  await listeners.get(port)?.server.close()
}

;(globalThis as unknown as { listenerBurstE2e: unknown }).listenerBurstE2e = { listen, served, close }
