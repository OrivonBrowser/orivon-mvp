import { describe, expect, it, vi } from 'vitest'
import { handleControlRequest } from '../ipc.js'
import type { ControlEvent } from '../ipc.js'
import { APP, OTHER, envelope, fakeMultiTransport, fakeTcpServer, frameFor, stubBroker, tick } from './ipc.test-helpers.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { PORT_CHANNEL } from '../../../main/channels.js'
import { fail } from '../../errors.js'

// `net.listenSecure` at the IPC layer, beside ipc-listen.test.ts: the control-channel half. The three properties
// `net.listen` has (the origin comes from the frame, the port goes only to that frame, an abandoned delivery releases
// the handle) are asserted for the secure method too, and what is new is the credentials: validated here, handed to
// the broker once and echoed nowhere, a refusal naming the option and never the value. The handshake each accepted
// connection carries is relay/tests/server.test.ts's.

const KEY_MARKER = '-----BEGIN PRIVATE KEY-----\nTOP-SECRET-KEY-BYTES\n-----END PRIVATE KEY-----\n'
const PAYLOAD = { port: 4443, cert: '-----BEGIN CERTIFICATE-----\nC\n-----END CERTIFICATE-----\n', key: KEY_MARKER }

async function listenSecure (
  options: { event?: ControlEvent, payload?: unknown, fake?: ReturnType<typeof fakeTcpServer> } = {}
): Promise<{ calls: BrokerCall[], result: unknown, transport: ReturnType<typeof fakeMultiTransport>, fake: ReturnType<typeof fakeTcpServer> }> {
  const calls: BrokerCall[] = []
  const fake = options.fake ?? fakeTcpServer()
  const broker = stubBroker(calls, { listenSecure: async () => fake.server })
  const transport = fakeMultiTransport()
  const result = await handleControlRequest(
    broker, options.event ?? frameFor(APP), envelope('net.listenSecure', options.payload ?? PAYLOAD), transport
  )
  await tick()
  return { calls, result, transport, fake }
}

describe('net.listenSecure over the control channel', () => {
  it('attributes the listen to the frame\'s origin and hands the broker the validated options', async () => {
    const { calls } = await listenSecure({ payload: { ...PAYLOAD, scope: 'network', passphrase: undefined, alpnProtocols: ['h2'] } })

    expect(calls).toEqual([{ method: 'net.listenSecure', origin: APP, args: { ...PAYLOAD, scope: 'network', alpnProtocols: ['h2'] } }])
  })

  it('accepts a pfx bundle in place of a cert and key', async () => {
    const pfx = new Uint8Array([1, 2, 3])
    const { calls } = await listenSecure({ payload: { port: 4443, pfx, passphrase: 'pw' } })

    expect(calls).toEqual([{ method: 'net.listenSecure', origin: APP, args: { port: 4443, pfx, passphrase: 'pw' } }])
  })

  it('returns a descriptor, never the server itself and never the credentials', async () => {
    const { result } = await listenSecure()

    expect(result).toEqual({ ok: true, id: expect.any(String), result: { id: 'handle-server-1', localAddress: '0.0.0.0', localPort: 4001 } })
    expect(JSON.stringify(result)).not.toContain('TOP-SECRET')
  })

  it('delivers the server\'s own port to the calling frame, tagged with the same handle id', async () => {
    const event = frameFor(APP)
    const postMessage = vi.spyOn(event.senderFrame!, 'postMessage')

    await listenSecure({ event })

    expect(postMessage).toHaveBeenCalledWith(PORT_CHANNEL, { handleId: 'handle-server-1' }, [expect.anything()])
  })

  it.each([
    ['no credentials', { port: 4443 }, /cert and key, or pfx/],
    ['a port out of range', { ...PAYLOAD, port: 70000 }, /port/],
    ['an unknown option', { ...PAYLOAD, SNICallback: 'x' }, /SNICallback/],
    ['a key that is not a string', { ...PAYLOAD, key: 5 }, /key/]
  ])('refuses %s as invalid without calling the broker or minting a port', async (_label, payload, expected) => {
    const calls: BrokerCall[] = []
    const transport = fakeMultiTransport()

    const result = await handleControlRequest(stubBroker(calls, {}), frameFor(APP), envelope('net.listenSecure', payload), transport)

    expect(result).toMatchObject({ ok: false, code: 'invalid', message: expect.stringMatching(expected) })
    expect(calls).toEqual([])
    expect(transport.pairs).toHaveLength(0)
  })

  it('never echoes a refused credential in its answer', async () => {
    const result = await handleControlRequest(
      stubBroker([], {}), frameFor(APP), envelope('net.listenSecure', { port: 4443, cert: KEY_MARKER, key: KEY_MARKER, passphrase: 5 }), fakeMultiTransport()
    )

    expect(result).toMatchObject({ ok: false, code: 'invalid' })
    expect(JSON.stringify(result)).not.toContain('TOP-SECRET')
  })

  it('propagates a denial from the broker without minting a port pair', async () => {
    const broker = stubBroker([], { listenSecure: async () => { throw fail('denied', 'tcp.listen is not granted to this origin') } })
    const transport = fakeMultiTransport()

    const result = await handleControlRequest(broker, frameFor(APP), envelope('net.listenSecure', PAYLOAD), transport)

    expect(result).toMatchObject({ ok: false, code: 'denied' })
    expect(transport.pairs).toHaveLength(0)
  })

  it('propagates credentials the runtime could not load as invalid', async () => {
    const broker = stubBroker([], { listenSecure: async () => { throw fail('invalid', 'key does not match cert') } })

    const result = await handleControlRequest(broker, frameFor(APP), envelope('net.listenSecure', PAYLOAD), fakeMultiTransport())

    expect(result).toMatchObject({ ok: false, code: 'invalid', message: 'key does not match cert' })
  })

  it('abandons the server rather than delivering its port to a frame that changed origin', async () => {
    const fake = fakeTcpServer()
    let origin = APP
    const senderFrame = { url: `${APP}/`, origin: APP, postMessage: vi.fn() } as never
    const event: ControlEvent = {
      senderFrame,
      sender: { mainFrame: senderFrame, session: {}, reload: vi.fn(), isDestroyed: () => false }
    }
    Object.defineProperty(event.senderFrame!, 'origin', { get: () => origin })
    Object.defineProperty(event.senderFrame!, 'url', { get: () => `${origin}/` })
    const broker = stubBroker([], { listenSecure: async () => { origin = OTHER; return fake.server } })

    const result = await handleControlRequest(broker, event, envelope('net.listenSecure', PAYLOAD), fakeMultiTransport())
    await tick()

    expect(result).toMatchObject({ ok: false, code: 'internal' })
    expect(fake.closeSpy).toHaveBeenCalled()
  })
})
