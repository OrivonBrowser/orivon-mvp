import { beforeEach, describe, expect, it, vi } from 'vitest'

// ./net.ts builds its socket bridge from `ipcRenderer` at module scope: the mock records what `call()` sends and keeps
// the PORT_CHANNEL listener, so a test can deliver the server's port the way the broker does.
const invoke = vi.fn()
const portListeners: Array<(event: { ports: unknown[] }, payload: unknown) => void> = []
vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: (...args: unknown[]) => invoke(...args),
    on: (_channel: string, listener: (event: { ports: unknown[] }, payload: unknown) => void) => { portListeners.push(listener) },
    removeListener: vi.fn()
  }
}))

const { netListenSecureBridge } = await import('./../net.js')

beforeEach(() => { invoke.mockReset() })

/** The payload of the control call the last invoke carried. */
function sentPayload (): unknown {
  return (invoke.mock.calls[0]?.[1] as { payload: unknown }).payload
}

/** A transferred DOM port as `wrapPort` sees it: the test sends through `deliver`, and reads what the bridge posts. */
function fakeDomPort (): { onmessage: ((event: { data: unknown, ports: unknown[] }) => void) | null, postMessage: (message: unknown) => void, close: () => void, deliver: (data: unknown, ports?: unknown[]) => void, sent: unknown[] } {
  const sent: unknown[] = []
  const port = {
    onmessage: null as ((event: { data: unknown, ports: unknown[] }) => void) | null,
    postMessage: (message: unknown) => { sent.push(message) },
    close: () => {},
    deliver: (data: unknown, ports: unknown[] = []) => { port.onmessage?.({ data, ports }) },
    sent
  }
  return port
}

describe('netListenSecureBridge -- the control call', () => {
  it('sends the options to net.listenSecure as they are, with an undefined scope left out', async () => {
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'invalid', message: 'x' })

    // A page can pass an undefined scope at runtime, which the contract's type does not allow.
    await netListenSecureBridge({ port: 8443, scope: undefined, cert: 'CERT', key: 'KEY' } as never).catch(() => {})

    expect(invoke.mock.calls[0]?.[1]).toMatchObject({ method: 'net.listenSecure' })
    expect(sentPayload()).toEqual({ port: 8443, cert: 'CERT', key: 'KEY' })
    expect('scope' in (sentPayload() as object)).toBe(false)
  })

  it('forwards a given scope and a pfx bundle untouched', async () => {
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'invalid', message: 'x' })
    const pfx = new Uint8Array([1, 2, 3])

    await netListenSecureBridge({ port: 8443, scope: 'network', pfx, passphrase: 'pw' }).catch(() => {})

    expect(sentPayload()).toEqual({ port: 8443, scope: 'network', pfx, passphrase: 'pw' })
  })

  it.each([[undefined], [null], [8443], ['8443']])('sends %s to the broker unchanged and rejects with its answer, never a TypeError', async (arg) => {
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'invalid', message: 'requires { port: number }' })

    const rejection = await netListenSecureBridge(arg as never).then(() => undefined, (error: unknown) => error)

    expect(rejection).not.toBeInstanceOf(TypeError)
    expect(rejection).toMatchObject({ code: 'invalid' })
    expect(sentPayload()).toBe(arg)
  })
})

describe('netListenSecureBridge -- a connection arrives with its handshake', () => {
  it('hands the connection\'s bridge the handshake its AcceptedMessage carried, and a plain one none', async () => {
    invoke.mockResolvedValue({ id: 'r', ok: true, result: { id: 'srv-1', localAddress: '0.0.0.0', localPort: 8443 } })
    const serverPort = fakeDomPort()
    for (const listener of portListeners) listener({ ports: [serverPort] }, { handleId: 'srv-1' })
    const bridge = await netListenSecureBridge({ port: 8443, cert: 'C', key: 'K' })
    const arrived: Array<{ id: string, tls?: unknown }> = []
    bridge.onConnection((socket) => { arrived.push(socket) })
    const handshake = { authorized: true, alpnProtocol: 'h2', peerCertificate: null, servername: 'app.example' }
    const base = { kind: 'accepted', handleId: 'srv-1', remoteAddress: '1.2.3.4', remotePort: 5, localAddress: '0.0.0.0', localPort: 8443 }

    serverPort.deliver({ ...base, socketId: 'c-1', handshake }, [fakeDomPort()])
    serverPort.deliver({ ...base, socketId: 'c-2' }, [fakeDomPort()])

    expect(arrived.map((socket) => socket.id)).toEqual(['c-1', 'c-2'])
    expect(arrived[0]?.tls).toEqual(handshake)
    expect('tls' in arrived[1]!).toBe(false)
  })
})
