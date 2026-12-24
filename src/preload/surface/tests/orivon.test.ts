import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_BUDGET } from '../../../main/channels.js'
import { asPage } from './main-world-socket.test-helpers.js'

// surface/orivon.ts imports `contextBridge`/`ipcRenderer` directly from
// 'electron' at module scope (including a module-load-time
// `ipcRenderer.on(PORT_CHANNEL, ...)` call in socket-bridge.ts) -- outside a
// real Electron process, requiring 'electron' from plain Node returns a
// path string, not this shape, so the module cannot even be imported
// without mocking it first.
const invoke = vi.fn()
const on = vi.fn()
const sendSync = vi.fn()
let executeInMainWorld: ReturnType<typeof vi.fn> | undefined
const exposeInMainWorld = vi.fn()

vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: (...args: unknown[]) => invoke(...args),
    on: (...args: unknown[]) => on(...args),
    sendSync: (...args: unknown[]) => sendSync(...args)
  },
  contextBridge: {
    exposeInMainWorld: (...args: unknown[]) => exposeInMainWorld(...args),
    get executeInMainWorld () { return executeInMainWorld },
    set executeInMainWorld (fn) { executeInMainWorld = fn }
  }
}))

const { exposeOrivon } = await import('../orivon.js')
const { TIMEOUT_MS } = await import('../control-call.js')

// socket-bridge.ts registers its PORT_CHANNEL listener exactly ONCE, at
// module load (surface/orivon.ts's module-level `createSocketBridge(...)`
// call, above) -- before any test's `beforeEach` runs. Capture it here,
// once, rather than searching `on.mock.calls` per test: `on.mockReset()`
// below wipes that call history on every test, but a listener reference
// captured now survives.
const portListener = on.mock.calls.find(([channel]) => channel === 'orivon:port')?.[1] as
  ((event: { ports: unknown[] }, payload: unknown) => void) | undefined

/**
 * Simulates a real executeInMainWorld: actually calls `installOrivon` (the
 * real one, via `func`) with a captured plain object as `target`, so the
 * resulting `orivon.net.connect` is the real wiring under test -- not a
 * mock standing in for it.
 */
function installViaFakeMainWorld (): Record<string, unknown> {
  const target: Record<string, unknown> = {}
  executeInMainWorld = vi.fn((opts: { func: (...args: unknown[]) => void, args: unknown[] }) => {
    opts.func(...opts.args, target)
  })
  return target
}

function okEnvelope (result: unknown): { id: string, ok: true, result: unknown } {
  return { id: 'r', ok: true, result }
}

beforeEach(() => {
  invoke.mockReset()
  on.mockReset()
  sendSync.mockReset()
  exposeInMainWorld.mockReset()
  executeInMainWorld = undefined
  // `fs.userSelected` needs a fresh user gesture -- defaulted to
  // present so tests exercising the picker's OWN wiring, not this gate,
  // are not incidentally testing it too (see orivon-user-activation.test.ts).
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: true } })
})

// exposeFallback()'s own tests (window.orivon with no executeInMainWorld, or
// where it throws) live in ./orivon-fallback.test.ts, split out under Rule 2's
// line budget.

// orivon.web.openContext (ADR-0019) through the REAL executeInMainWorld
// path end to end: surface/web.ts's webOpenContextBridge, control-call.ts's
// call(), and main-world-socket.ts's buildWebContext all wired together via
// installViaFakeMainWorld's real installOrivon call -- not a unit-level
// double for any of them.
describe('exposeOrivon -- orivon.web.openContext, real wiring end to end', () => {
  it('opens a context and evaluates a script through it', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      if (envelope.method === 'web.openContext') return okEnvelope({ id: 'ctx-1', origin: 'https://example.com' })
      if (envelope.method === 'web.evaluate') return okEnvelope('https://example.com')
      return okEnvelope(undefined) // web.awaitClose's own watch loop: left pending is fine, this stubs it settled
    })
    exposeOrivon()

    const orivon = asPage(target.orivon) as {
      web: { openContext: (origin: string) => Promise<{ id: string, origin: string, evaluate: (s: string) => Promise<unknown> }> }
    }
    const context = await orivon.web.openContext('https://example.com')
    const result = await context.evaluate('location.origin')

    expect(context.id).toBe('ctx-1')
    expect(result).toBe('https://example.com')
  })
})

describe('exposeOrivon -- P-F4: a failure after net.connect cleans up the broker-side socket', () => {
  it('fires net.close when waitForPort never delivers (the 35s timeout)', async () => {
    vi.useFakeTimers()
    try {
      const target = installViaFakeMainWorld()
      invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: { id?: string } }) => {
        if (envelope.method === 'net.connect') {
          return okEnvelope({ id: 'sock-1', remoteAddress: '1.2.3.4', remotePort: 80, localAddress: '10.0.0.1', localPort: 1 })
        }
        return okEnvelope(undefined) // net.close and anything else: succeed immediately
      })

      exposeOrivon()
      const orivon = asPage(target.orivon) as { net: { connect: (opts: unknown) => Promise<unknown> } }

      const connecting = orivon.net.connect({ host: 'x.example', port: 80 })
      const assertion = expect(connecting).rejects.toBeDefined()
      // socketBridge's own waitForPort timeout is a hardcoded 35s default,
      // independent of TIMEOUT_MS.net -- advance past both.
      await vi.advanceTimersByTimeAsync(35_001)
      await assertion

      const closeCalls = invoke.mock.calls.filter(([, envelope]) => (envelope as { method: string }).method === 'net.close')
      expect(closeCalls).toHaveLength(1)
      expect((closeCalls[0]?.[1] as { payload: { id: string } }).payload).toMatchObject({ id: 'sock-1' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('the same cleanup fires for net.connectSecure -- netConnectSecureBridge is not a second, divergent copy', async () => {
    vi.useFakeTimers()
    try {
      const target = installViaFakeMainWorld()
      invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: { id?: string } }) => {
        if (envelope.method === 'net.connectSecure') {
          return okEnvelope({ id: 'sock-secure-1', remoteAddress: '1.2.3.4', remotePort: 443, localAddress: '10.0.0.1', localPort: 1 })
        }
        return okEnvelope(undefined)
      })

      exposeOrivon()
      const orivon = asPage(target.orivon) as { net: { connectSecure: (opts: unknown) => Promise<unknown> } }

      const connecting = orivon.net.connectSecure({ host: 'x.example', port: 443 })
      const assertion = expect(connecting).rejects.toBeDefined()
      await vi.advanceTimersByTimeAsync(35_001)
      await assertion

      const closeCalls = invoke.mock.calls.filter(([, envelope]) => (envelope as { method: string }).method === 'net.close')
      expect(closeCalls).toHaveLength(1)
      expect((closeCalls[0]?.[1] as { payload: { id: string } }).payload).toMatchObject({ id: 'sock-secure-1' })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('exposeOrivon -- P-F5: control-call failures are always OrivonError-shaped', () => {
  // UPDATED FOR A152 (docs/open-questions.md): this used to assert
  // `not.toBeInstanceOf(Error)`, matching ../../orivon-error.ts's own
  // isolated-world `call()` throwing a plain object -- correct as far as
  // it went, but `installViaFakeMainWorld` above calls installOrivon's
  // `func` directly, in this SAME realm, with no real contextBridge
  // crossing to lose or restore an Error's prototype. A152 fixed
  // installOrivon (../main-world-socket.ts's `callRevived`) to rebuild a
  // real Error from any OrivonError-shaped rejection a `bridge.*` call
  // produces, precisely so a page sees a real Error whether or not the
  // crossing that ran ahead of it happened to preserve one -- so a page
  // now DOES see `instanceof Error` here too, restoring the contract
  // (`OrivonError extends Error`, ../../../contracts/errors.ts) for every
  // orivon.* consumer, not only @orivon/shim/.
  it('call()\'s failure is OrivonError-shaped, and installOrivon hands the page a real Error built from it', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockRejectedValue(new Error("Error invoking remote method 'orivon:control': something internal"))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    exposeOrivon()
    const orivon = asPage(target.orivon) as { app: { manifest: () => Promise<unknown> } }

    let reason: unknown
    try { await orivon.app.manifest() } catch (error) { reason = error }

    expect(reason).toBeInstanceOf(Error)
    expect(reason).toMatchObject({ name: 'OrivonError', code: 'internal' })
    // The real failure is still logged for debugging, just not handed to the page.
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('call() throws an OrivonError carrying the broker\'s real code when the broker replies with a failure envelope', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: 'outside the granted pattern' })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { app: { manifest: () => Promise<unknown> } }

    await expect(orivon.app.manifest()).rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
  })
})

describe('exposeOrivon -- P-F11: end-to-end wiring smoke, through the real contextBridge shape', () => {
  it('a successful net.connect resolves a socket with the descriptor fields intact', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockImplementation(async (_channel: string, envelope: { method: string }) => {
      if (envelope.method === 'net.connect') {
        return okEnvelope({ id: 'sock-2', remoteAddress: '93.184.216.34', remotePort: 443, localAddress: '10.0.0.5', localPort: 4321 })
      }
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { net: { connect: (opts: unknown) => Promise<Record<string, unknown>> } }
    const connecting = orivon.net.connect({ host: 'x.example', port: 443 })

    // Deliver the port over PORT_CHANNEL -- socket-bridge.ts's own listener.
    portListener?.({ ports: [fakeMessagePort()] }, { handleId: 'sock-2' })

    const socket = await connecting
    expect(socket.id).toBe('sock-2')
    expect(socket.remoteAddress).toBe('93.184.216.34')
    expect(socket.readable).toBeInstanceOf(ReadableStream)
    expect(socket.writable).toBeInstanceOf(WritableStream)
  })

  it('a successful net.connectSecure calls the "net.connectSecure" method, not "net.connect", and resolves a socket with the descriptor fields intact', async () => {
    const target = installViaFakeMainWorld()
    const seenMethods: string[] = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string }) => {
      seenMethods.push(envelope.method)
      if (envelope.method === 'net.connectSecure') {
        return okEnvelope({ id: 'sock-3', remoteAddress: '93.184.216.34', remotePort: 443, localAddress: '10.0.0.5', localPort: 4322 })
      }
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { net: { connectSecure: (opts: unknown) => Promise<Record<string, unknown>> } }
    const connecting = orivon.net.connectSecure({ host: 'x.example', port: 443 })

    portListener?.({ ports: [fakeMessagePort()] }, { handleId: 'sock-3' })

    const socket = await connecting
    expect(socket.id).toBe('sock-3')
    expect(socket.readable).toBeInstanceOf(ReadableStream)
    expect(socket.writable).toBeInstanceOf(WritableStream)
    expect(seenMethods).toContain('net.connectSecure')
    expect(seenMethods).not.toContain('net.connect')
  })

  it('net.connectSecure propagates a real OrivonError (e.g. "denied") rather than a raw rejection', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: 'https.connect is not granted to this origin' })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { net: { connectSecure: (opts: unknown) => Promise<unknown> } }

    await expect(orivon.net.connectSecure({ host: 'x.example', port: 443 }))
      .rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('id.publicKey and id.sign round-trip through call() and installOrivon with the real payload shape', async () => {
    const target = installViaFakeMainWorld()
    const publicKey = new Uint8Array([4, 1, 2, 3])
    const signature = new Uint8Array([5, 5, 5])
    const seenEnvelopes: Array<{ method: string, payload: unknown }> = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      seenEnvelopes.push({ method: envelope.method, payload: envelope.payload })
      if (envelope.method === 'id.publicKey') return okEnvelope(publicKey)
      if (envelope.method === 'id.sign') return okEnvelope(signature)
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as {
      id: {
        publicKey: (opts: { curve: string }) => Promise<Uint8Array>
        sign: (opts: { curve: string, payload: Uint8Array }) => Promise<Uint8Array>
      }
    }
    const payload = new Uint8Array([9, 9])

    expect(await orivon.id.publicKey({ curve: 'P-256' })).toEqual(publicKey)
    expect(await orivon.id.sign({ curve: 'P-256', payload })).toEqual(signature)
    expect(seenEnvelopes).toEqual([
      { method: 'id.publicKey', payload: { curve: 'P-256' } },
      { method: 'id.sign', payload: { curve: 'P-256', payload } }
    ])
  })

  it('id.sign propagates a real OrivonError (e.g. "denied") rather than a raw rejection', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: 'id is not granted to this origin for this curve' })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { id: { sign: (opts: { curve: string, payload: Uint8Array }) => Promise<Uint8Array> } }

    await expect(orivon.id.sign({ curve: 'P-256', payload: new Uint8Array(1) }))
      .rejects.toMatchObject({ code: 'denied' })
  })

  it('net.lookup round-trips through call() and installOrivon -- plain data, no PORT_CHANNEL involved', async () => {
    const target = installViaFakeMainWorld()
    const answers = [{ address: '93.184.216.34', family: 'IPv4' }, { address: '2606:2800:220:1::1', family: 'IPv6' }]
    const seenEnvelopes: Array<{ method: string, payload: unknown }> = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      seenEnvelopes.push({ method: envelope.method, payload: envelope.payload })
      if (envelope.method === 'net.lookup') return okEnvelope(answers)
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { net: { lookup: (opts: { hostname: string }) => Promise<unknown> } }

    // No portListener delivery step (unlike net.connect's own test above):
    // this resolves the instant the CONTROL_CHANNEL reply arrives.
    expect(await orivon.net.lookup({ hostname: 'api.example.com' })).toEqual(answers)
    expect(seenEnvelopes).toEqual([{ method: 'net.lookup', payload: { hostname: 'api.example.com' } }])
  })

  it('net.lookup propagates a real OrivonError (e.g. "denied") rather than a raw rejection', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: 'the hostname was not authorised by any held network grant' })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { net: { lookup: (opts: { hostname: string }) => Promise<unknown> } }

    await expect(orivon.net.lookup({ hostname: 'what-i-stole.attacker.example' }))
      .rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('app.requestGrant round-trips through call() and installOrivon, with patterns present or omitted', async () => {
    const target = installViaFakeMainWorld()
    const seenEnvelopes: Array<{ method: string, payload: unknown }> = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      seenEnvelopes.push({ method: envelope.method, payload: envelope.payload })
      return okEnvelope(true)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as {
      app: { requestGrant: (request: { capability: string, patterns?: readonly string[] }) => Promise<boolean> }
    }

    expect(await orivon.app.requestGrant({ capability: 'tcp.connect', patterns: ['*:443'] })).toBe(true)
    expect(await orivon.app.requestGrant({ capability: 'fs' })).toBe(true)
    expect(seenEnvelopes).toEqual([
      { method: 'app.requestGrant', payload: { capability: 'tcp.connect', patterns: ['*:443'] } },
      { method: 'app.requestGrant', payload: { capability: 'fs' } }
    ])
  })

  it('app.requestGrant resolves false rather than throwing when the broker declines (its own contract, not an error)', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue(okEnvelope(false))

    exposeOrivon()
    const orivon = asPage(target.orivon) as { app: { requestGrant: (request: { capability: string }) => Promise<boolean> } }

    expect(await orivon.app.requestGrant({ capability: 'fs' })).toBe(false)
  })

  it('fs.mkdir/readdir/stat/rm/rename round-trip through call() and installOrivon with the real payload shape', async () => {
    const target = installViaFakeMainWorld()
    const entries = ['a.txt', 'sub']
    const stat = { size: 3, isFile: true, isDirectory: false, mtimeMs: 123 }
    const seenEnvelopes: Array<{ method: string, payload: unknown }> = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      seenEnvelopes.push({ method: envelope.method, payload: envelope.payload })
      if (envelope.method === 'fs.readdir') return okEnvelope(entries)
      if (envelope.method === 'fs.stat') return okEnvelope(stat)
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as {
      fs: {
        mkdir: (path: string, opts?: { recursive?: boolean }) => Promise<void>
        readdir: (path: string) => Promise<readonly string[]>
        stat: (path: string) => Promise<unknown>
        rm: (path: string, opts?: { recursive?: boolean }) => Promise<void>
        rename: (from: string, to: string) => Promise<void>
      }
    }

    await orivon.fs.mkdir('a/b', { recursive: true })
    expect(await orivon.fs.readdir('a')).toEqual(entries)
    expect(await orivon.fs.stat('a/b.txt')).toEqual(stat)
    await orivon.fs.rm('a/b', { recursive: true })
    await orivon.fs.rename('old.txt', 'new.txt')

    expect(seenEnvelopes).toEqual([
      { method: 'fs.mkdir', payload: { path: 'a/b', recursive: true } },
      { method: 'fs.readdir', payload: { path: 'a' } },
      { method: 'fs.stat', payload: { path: 'a/b.txt' } },
      { method: 'fs.rm', payload: { path: 'a/b', recursive: true } },
      { method: 'fs.rename', payload: { from: 'old.txt', to: 'new.txt' } }
    ])
  })

  it('fs.rm propagates a real OrivonError (e.g. "denied") rather than a raw rejection', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: "the path is outside this app's files directory" })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { rm: (path: string) => Promise<void> } }

    await expect(orivon.fs.rm('../../etc/passwd')).rejects.toMatchObject({ code: 'denied' })
  })
})

// orivon.fs.open (A184) -- exercised end to end through the REAL
// installOrivon/buildFile wiring (installViaFakeMainWorld calls installOrivon
// for real, unlike a hand-built stub), the same way fs.mkdir/readdir/stat/
// rm/rename are above. main-world-socket-fs.test.ts proves buildFile's own
// wrapping in isolation; this proves the whole path -- surface/orivon.ts's
// fsOpen, through installOrivon, through call(), to a mocked ipcRenderer.
describe('exposeOrivon -- P-F11 continued: net.listen (A114, d-0028)', () => {
  it('a successful net.listen resolves a TcpServer, and an AcceptedMessage on its own port yields a real TcpSocket', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockImplementation(async (_channel: string, envelope: { method: string }) => {
      if (envelope.method === 'net.listen') {
        return okEnvelope({ id: 'srv-1', localAddress: '0.0.0.0', localPort: 4001 })
      }
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { net: { listen: (opts: unknown) => Promise<{ id: string, localAddress: string, localPort: number, connections: ReadableStream }> } }
    const listening = orivon.net.listen({ port: 4001 })

    // Deliver the SERVER's own port over PORT_CHANNEL -- socket-bridge.ts's
    // listener is kind-agnostic (its own header), the same one net.connect's
    // test above uses.
    const serverPort = fakeMessagePort() as { postMessage: () => void, onmessage?: (e: { data: unknown, ports: unknown[] }) => void, close: () => void }
    portListener?.({ ports: [serverPort] }, { handleId: 'srv-1' })

    const server = await listening
    expect(server.id).toBe('srv-1')
    expect(server.localAddress).toBe('0.0.0.0')
    expect(server.localPort).toBe(4001)

    const reader = server.connections.getReader()
    const reading = reader.read()
    await Promise.resolve() // let pull() fire and post the reused accept-demand credit message

    // The accepted connection's OWN port, transferred with the AcceptedMessage
    // (A114/d-0028) rather than inside it -- never a second PORT_CHANNEL round trip.
    const acceptedPort = fakeMessagePort()
    serverPort.onmessage?.({
      data: {
        kind: 'accepted', handleId: 'srv-1', socketId: 'acc-1',
        remoteAddress: '1.2.3.4', remotePort: 5555, localAddress: '10.0.0.5', localPort: 4001
      },
      ports: [acceptedPort]
    })

    const { value: socket } = (await reading) as { value: { id: string, readable: unknown, writable: unknown } }
    expect(socket.id).toBe('acc-1')
    expect(socket.readable).toBeInstanceOf(ReadableStream)
    expect(socket.writable).toBeInstanceOf(WritableStream)
  })
})

describe('exposeOrivon -- the scope of net.listen and net.udpBind (ADR-0034)', () => {
  /** Runs `call` on `orivon.net`, answers its envelope, delivers its port, and returns the payload the broker was sent. */
  async function payloadSent (method: 'listen' | 'udpBind', opts: unknown): Promise<unknown> {
    const target = installViaFakeMainWorld()
    const wire = method === 'listen' ? 'net.listen' : 'net.udpBind'
    let sent: unknown
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      if (envelope.method === wire) {
        sent = envelope.payload
        return okEnvelope({ id: 'h-1', localAddress: '127.0.0.1', localPort: 4001 })
      }
      return okEnvelope(undefined)
    })
    exposeOrivon()
    const orivon = asPage(target.orivon) as { net: Record<string, (opts: unknown) => Promise<unknown>> }
    const pending = orivon.net[method]!(opts)
    // The rejection is the test's to ignore: only the payload matters here.
    pending.catch(() => {})
    await Promise.resolve()
    await Promise.resolve()
    return sent
  }

  it.each(['listen', 'udpBind'] as const)('net.%s sends the scope the app passed', async (method) => {
    expect(await payloadSent(method, { port: 4001, scope: 'local' })).toEqual({ port: 4001, scope: 'local' })
    expect(await payloadSent(method, { port: 4001, scope: 'network' })).toEqual({ port: 4001, scope: 'network' })
  })

  it.each(['listen', 'udpBind'] as const)('net.%s leaves scope out when the app omitted it, so the broker default applies', async (method) => {
    const sent = await payloadSent(method, { port: 4001 })
    expect(sent).toEqual({ port: 4001 })
    expect(sent).not.toHaveProperty('scope')
  })

  it.each(['listen', 'udpBind'] as const)('net.%s forwards an unrecognised scope untouched, for the broker to refuse', async (method) => {
    expect(await payloadSent(method, { port: 4001, scope: 'lan' })).toEqual({ port: 4001, scope: 'lan' })
  })
})

describe('exposeOrivon -- fs.open and its handle-scoped siblings', () => {
  it('open, then read/write/fstat/truncate/sync/close, each send the right CONTROL_CHANNEL envelope', async () => {
    const target = installViaFakeMainWorld()
    const stat = { size: 4, isFile: true, isDirectory: false, mtimeMs: 9 }
    const seenEnvelopes: Array<{ method: string, payload: unknown }> = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      seenEnvelopes.push({ method: envelope.method, payload: envelope.payload })
      if (envelope.method === 'fs.open') return okEnvelope({ id: 'h1' })
      if (envelope.method === 'fs.read') return okEnvelope(new Uint8Array([1, 2]))
      if (envelope.method === 'fs.write') return okEnvelope(2)
      if (envelope.method === 'fs.fstat') return okEnvelope(stat)
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as {
      fs: {
        open: (path: string, flags: string) => Promise<{
          id: string
          read: (opts: { position: number, length: number }) => Promise<Uint8Array>
          write: (opts: { position: number, data: Uint8Array }) => Promise<number>
          stat: () => Promise<unknown>
          truncate: (length: number) => Promise<void>
          sync: () => Promise<void>
          close: () => Promise<void>
        }>
      }
    }

    const file = await orivon.fs.open('piece.bin', 'w+')
    expect(file.id).toBe('h1')
    expect(Array.from(await file.read({ position: 4, length: 2 }))).toEqual([1, 2])
    expect(await file.write({ position: 0, data: new Uint8Array([9, 9]) })).toBe(2)
    expect(await file.stat()).toEqual(stat)
    await file.truncate(10)
    await file.sync()
    await file.close()

    expect(seenEnvelopes).toEqual([
      { method: 'fs.open', payload: { path: 'piece.bin', flags: 'w+' } },
      { method: 'fs.read', payload: { id: 'h1', position: 4, length: 2 } },
      { method: 'fs.write', payload: { id: 'h1', position: 0, data: new Uint8Array([9, 9]) } },
      { method: 'fs.fstat', payload: { id: 'h1' } },
      { method: 'fs.truncate', payload: { id: 'h1', length: 10 } },
      { method: 'fs.sync', payload: { id: 'h1' } },
      { method: 'fs.close', payload: { id: 'h1' } }
    ])
  })

  it('fs.open propagates a real OrivonError (e.g. "denied") rather than a raw rejection', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: 'fs is not granted to this origin' })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { open: (path: string, flags: string) => Promise<unknown> } }

    await expect(orivon.fs.open('a', 'r')).rejects.toMatchObject({ code: 'denied' })
  })

  it('a read against an already-revoked handle propagates \'revoked\', not a raw rejection', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockImplementation(async (_channel: string, envelope: { method: string }) => {
      if (envelope.method === 'fs.open') return okEnvelope({ id: 'h1' })
      return { id: 'r', ok: false, code: 'revoked', message: 'the grant authorising this fs operation was withdrawn' }
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as {
      fs: { open: (path: string, flags: string) => Promise<{ read: (opts: { position: number, length: number }) => Promise<Uint8Array> }> }
    }
    const file = await orivon.fs.open('a', 'r')

    await expect(file.read({ position: 0, length: 1 })).rejects.toMatchObject({ code: 'revoked' })
  })
})

// A194, d-0032: the FILE shape only -- see transport/dispatch/fs.ts's own comment on
// why the folder shape (DirectoryHandle) has no page delivery. The type
// this closure exposes omits `directory` entirely (checked below), and
// every returned handle reuses fs.open's own read/write/fstat/truncate/
// sync/close wiring -- proven above already, so this suite proves the
// picker-specific parts: the envelope, the array, and the denied path.
describe('exposeOrivon -- fs.userSelected (A194, d-0032) -- the file shape only', () => {
  it('sends one fs.userSelected envelope and wraps each returned descriptor into a usable file handle', async () => {
    const target = installViaFakeMainWorld()
    const seenEnvelopes: Array<{ method: string, payload: unknown }> = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      seenEnvelopes.push({ method: envelope.method, payload: envelope.payload })
      if (envelope.method === 'fs.userSelected') return okEnvelope([{ id: 'p1' }, { id: 'p2' }])
      if (envelope.method === 'fs.read') return okEnvelope(new Uint8Array([1]))
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as {
      fs: {
        userSelected: (opts?: { multiple?: boolean }) => Promise<ReadonlyArray<{
          id: string
          read: (opts: { position: number, length: number }) => Promise<Uint8Array>
        }>>
      }
    }

    const files = await orivon.fs.userSelected({ multiple: true })

    expect(files.map((f) => f.id)).toEqual(['p1', 'p2'])
    expect(Array.from(await files[0]?.read({ position: 0, length: 1 }) ?? [])).toEqual([1])
    expect(seenEnvelopes[0]).toEqual({ method: 'fs.userSelected', payload: { multiple: true } })
    expect(seenEnvelopes[1]).toEqual({ method: 'fs.read', payload: { id: 'p1', position: 0, length: 1 } })
  })

  it('a cancelled picker resolves an empty array, never a rejection', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue(okEnvelope([]))

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { userSelected: () => Promise<readonly unknown[]> } }

    await expect(orivon.fs.userSelected()).resolves.toEqual([])
  })

  it('waits as long for a person at the picker as for one at a grant prompt, in both shapes', async () => {
    const target = installViaFakeMainWorld()
    const budgets: number[] = []
    invoke.mockImplementation(async (_channel: string, envelope: { timeoutMs: number }) => { budgets.push(envelope.timeoutMs); return okEnvelope(null) })
    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { userSelected: (opts?: { directory?: boolean }) => Promise<unknown> } }

    await orivon.fs.userSelected({ directory: true }).catch(() => {})
    await orivon.fs.userSelected().catch(() => {})

    expect(budgets).toEqual([TIMEOUT_MS.grant, TIMEOUT_MS.grant])
  })
})

describe('exposeOrivon -- fs.userSelected (A195, closing A194) -- the folder shape', () => {
  it('sends one fs.userSelected { directory: true } envelope and wraps the descriptor into a usable directory handle', async () => {
    const target = installViaFakeMainWorld()
    const seenEnvelopes: Array<{ method: string, payload: unknown }> = []
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      seenEnvelopes.push({ method: envelope.method, payload: envelope.payload })
      if (envelope.method === 'fs.userSelected') return okEnvelope({ id: 'dir-1' })
      if (envelope.method === 'fs.dirReaddir') return okEnvelope(['a.txt'])
      if (envelope.method === 'fs.dirOpen') return okEnvelope({ id: 'file-1' })
      if (envelope.method === 'fs.read') return okEnvelope(new Uint8Array([9]))
      return okEnvelope(undefined)
    })

    exposeOrivon()
    const orivon = asPage(target.orivon) as {
      fs: {
        userSelected: (opts: { directory: true }) => Promise<{
          id: string
          readdir: (path?: string) => Promise<readonly string[]>
          open: (path: string, flags: string) => Promise<{ id: string, read: (opts: { position: number, length: number }) => Promise<Uint8Array> }>
        } | null>
      }
    }

    const dir = await orivon.fs.userSelected({ directory: true })

    expect(dir?.id).toBe('dir-1')
    expect(await dir?.readdir()).toEqual(['a.txt'])
    const file = await dir?.open('piece.bin', 'w+')
    expect(file?.id).toBe('file-1')
    // The whole point of routing DirectoryHandle.open() through fs.open's
    // own mechanism: the id it returns is usable via the SAME fs.read case
    // fs.open already wired, with no dirOpen-specific read path anywhere.
    expect(Array.from(await file?.read({ position: 0, length: 1 }) ?? [])).toEqual([9])
    expect(seenEnvelopes[0]).toEqual({ method: 'fs.userSelected', payload: { directory: true } })
    expect(seenEnvelopes[1]).toEqual({ method: 'fs.dirReaddir', payload: { id: 'dir-1' } })
  })

  it('a cancelled folder pick resolves null, never a rejection', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue(okEnvelope(null))

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { userSelected: (opts: { directory: true }) => Promise<unknown> } }

    await expect(orivon.fs.userSelected({ directory: true })).resolves.toBeNull()
  })
})

describe('exposeOrivon -- fs.readFileSync (ADR-0016)', () => {
  it('calls ipcRenderer.sendSync, not .invoke, and returns the bytes synchronously on success', () => {
    const target = installViaFakeMainWorld()
    const bytes = new Uint8Array([7, 7, 7])
    sendSync.mockReturnValue({ ticket: 't1', answer: { id: '', ok: true, result: bytes } })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }
    const result = orivon.fs.readFileSync('/a/b.txt')

    expect(result).toBe(bytes)
    expect(invoke).not.toHaveBeenCalled()
    expect(sendSync).toHaveBeenCalledWith('orivon:control-sync', { op: 'readFile', args: ['/a/b.txt'] }, undefined)
  })

  it('makes a call again with the ticket it is told, shows the last ticket from then on, and gives up on a browser that takes none', () => {
    const target = installViaFakeMainWorld()
    const answer = { id: '', ok: true, result: new Uint8Array([1]) }
    sendSync.mockReturnValueOnce({ ticket: 't1' }).mockReturnValueOnce({ ticket: 't2', answer }).mockReturnValueOnce({ ticket: 't3', answer })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }
    orivon.fs.readFileSync('/a')
    orivon.fs.readFileSync('/b')
    expect(sendSync.mock.calls.map((args) => [(args[1] as { args: string[] }).args[0], args[2] as unknown]).slice(1)).toEqual([['/a', 't1'], ['/b', 't2']])

    sendSync.mockReturnValue({ ticket: 'never' })
    expect(() => orivon.fs.readFileSync('/c')).toThrow(expect.objectContaining({ code: 'internal' }))
  })

  it('throws an OrivonError-shaped object (not a rejection) on a denial, with no platformCode', () => {
    const target = installViaFakeMainWorld()
    sendSync.mockReturnValue({ ticket: 't1', answer: { id: '', ok: false, code: 'denied', message: 'fs is not granted to this origin' } })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }

    let caught: unknown
    try {
      orivon.fs.readFileSync('/a/b.txt')
    } catch (e) {
      caught = e
    }
    expect(caught).toMatchObject({ name: 'OrivonError', code: 'denied' })
    expect((caught as { platformCode?: unknown }).platformCode).toBeUndefined()
  })

  it('a traversal attempt is refused the same way a legal path succeeds is proven -- as a denial, not a crash or a silent bypass', () => {
    const target = installViaFakeMainWorld()
    sendSync.mockReturnValue({ ticket: 't1', answer: { id: '', ok: false, code: 'denied', message: "the path is outside this app's files directory" } })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }

    let caught: unknown
    try {
      orivon.fs.readFileSync('../../../etc/passwd')
    } catch (e) {
      caught = e
    }
    expect(sendSync).toHaveBeenCalledWith('orivon:control-sync', { op: 'readFile', args: ['../../../etc/passwd'] }, expect.anything())
    expect(caught).toMatchObject({ name: 'OrivonError', code: 'denied' })
  })

  it('a notFound failure carries the errno as platformCode, matching the async fs.readFile shape', () => {
    const target = installViaFakeMainWorld()
    sendSync.mockReturnValue({ ticket: 't1', answer: { id: '', ok: false, code: 'notFound', message: 'the filesystem operation failed', platformCode: 'ENOENT' } })

    exposeOrivon()
    const orivon = asPage(target.orivon) as { fs: { readFileSync: (path: string) => Uint8Array } }

    let caught: unknown
    try {
      orivon.fs.readFileSync('/missing.txt')
    } catch (e) {
      caught = e
    }
    expect(caught).toMatchObject({ name: 'OrivonError', code: 'notFound', platformCode: 'ENOENT' })
  })
})

// orivon.use through the REAL executeInMainWorld path: use.ts's bridge closures, control-call.ts's call() and the handle
// building in main-world-socket.ts's installOrivon, wired together.
describe('exposeOrivon -- orivon.use, real wiring end to end', () => {
  it('asks once, builds a handle, and sends a function call with the code, the function and the arguments', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockImplementation(async (_channel: string, envelope: { method: string, payload: unknown }) => {
      if (envelope.method === 'use.request') return okEnvelope([{ code: 'BTC_0_1', functions: ['balance'] }, null])
      return okEnvelope({ sats: 5 })
    })
    exposeOrivon()
    const orivon = asPage(target.orivon) as { use: (codes: string[]) => Promise<[{ code: string, balance: (address: string) => Promise<unknown> }, null]> }

    const [handle, none] = await orivon.use(['BTC_0_1', 'ETH_0_1'])
    const answer = await asPage(handle).balance('addr')

    expect(none).toBeNull()
    expect(answer).toEqual({ sats: 5 })
    const sent = invoke.mock.calls.map(([, envelope]) => envelope as { method: string, payload: unknown, timeoutMs: number })
    expect(sent.map(({ method, payload }) => ({ method, payload }))).toEqual([
      { method: 'use.request', payload: { codes: ['BTC_0_1', 'ETH_0_1'] } },
      { method: 'use.call', payload: { code: 'BTC_0_1', fn: 'balance', args: ['addr'] } }
    ])
    expect(sent.map((envelope) => envelope.timeoutMs)).toEqual([NO_BUDGET, TIMEOUT_MS.useCall])
  })

  it('rejects with the broker\'s code when the person says Not now', async () => {
    const target = installViaFakeMainWorld()
    invoke.mockResolvedValue({ id: 'r', ok: false, code: 'denied', message: 'the request was declined' })
    exposeOrivon()
    const orivon = asPage(target.orivon) as { use: (code: string) => Promise<unknown> }

    await expect(orivon.use('BTC_0_1')).rejects.toMatchObject({ name: 'OrivonError', code: 'denied' })
  })
})

/** A minimal stand-in for the DOM MessagePort wrapPort() adapts -- enough for postMessage/onmessage/close to be exercised without throwing. */
function fakeMessagePort (): { postMessage: () => void, onmessage: unknown, close: () => void } {
  return { postMessage: () => {}, onmessage: undefined, close: () => {} }
}
