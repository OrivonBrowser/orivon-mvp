// installOrivon's net.listenSecure: the page's `TcpServer` whose connections carry the handshake their TLS listener
// established. ./main-world-socket-listen.test.ts holds the accept-demand property (highWaterMark: 0), which the
// secure server shares by sharing `buildServer`; this file is only what a secure listener adds: the options reach the
// bridge as they are, a connection arrives with its handshake frozen onto it, and a plain listener's does not.

import { describe, expect, it, vi } from 'vitest'
import { installOrivon } from '../main-world-socket.js'
import { LIMITS, asPage, fakeBridge, fakeServerBridgeResult, fakeSocketBridgeResult, tick } from './main-world-socket.test-helpers.js'

type Page = { net: { listenSecure: (opts: unknown) => Promise<Record<string, unknown>>, listen: (opts: unknown) => Promise<Record<string, unknown>> } }

const RAW = new Uint8Array([48, 3])
const PEER = {
  subject: { CN: 'client.lan' }, issuer: { CN: 'ca.lan' }, valid_from: 'a', valid_to: 'b',
  serialNumber: '01', fingerprint: 'AA', fingerprint256: 'BB', raw: RAW
}

function target (): { page: Page, server: ReturnType<typeof fakeServerBridgeResult>, netListenSecure: ReturnType<typeof vi.fn> } {
  const server = fakeServerBridgeResult()
  const netListenSecure = vi.fn(async () => server)
  const placed: Record<string, unknown> = {}
  installOrivon({ ...fakeBridge(fakeSocketBridgeResult(), undefined, undefined, undefined, server), netListenSecure }, LIMITS, placed)
  return { page: asPage(placed.orivon) as unknown as Page, server, netListenSecure }
}

async function firstConnection (server: ReturnType<typeof fakeServerBridgeResult>, listener: Record<string, unknown>, socket: ReturnType<typeof fakeSocketBridgeResult>): Promise<Record<string, unknown>> {
  const reader = (listener.connections as ReadableStream).getReader()
  const reading = reader.read()
  await tick()
  server.emitConnection(socket)
  const { value } = (await reading) as { value: Record<string, unknown> }
  reader.releaseLock()
  return value
}

describe('installOrivon -- net.listenSecure', () => {
  it('hands the bridge the options as the page gave them and returns a TcpServer', async () => {
    const { page, netListenSecure } = target()
    const options = { port: 8443, scope: 'network', cert: 'CERT', key: 'KEY', alpnProtocols: ['h2'] }

    const listener = await page.net.listenSecure(options)

    expect(netListenSecure).toHaveBeenCalledExactlyOnceWith(options)
    expect(listener).toMatchObject({ id: 's1', localPort: 6881 })
    expect(listener.connections).toBeInstanceOf(ReadableStream)
  })

  it('reports no accept demand until the page reads, as listen does', async () => {
    const { page, server } = target()
    await page.net.listenSecure({ port: 8443, cert: 'C', key: 'K' })

    await tick()

    expect(server.reportAcceptedCalls).toBe(0)
  })

  it('freezes the handshake onto each accepted socket, the peer certificate included', async () => {
    const { page, server } = target()
    const listener = await page.net.listenSecure({ port: 8443, cert: 'C', key: 'K' })
    const socket = Object.assign(fakeSocketBridgeResult(), {
      tls: { authorized: true, alpnProtocol: 'h2' as const, peerCertificate: PEER, servername: 'app.example' }
    })

    const accepted = await firstConnection(server, listener, socket)

    expect(accepted).toMatchObject({ authorized: true, alpnProtocol: 'h2', servername: 'app.example' })
    expect('authorizationError' in accepted).toBe(false)
    const cert = accepted.peerCertificate as { subject: Record<string, string>, issuer: Record<string, string>, raw: Uint8Array }
    expect(cert.subject).toEqual({ CN: 'client.lan' })
    expect(cert.raw).toEqual(RAW)
    expect(Object.isFrozen(cert) && Object.isFrozen(cert.subject) && Object.isFrozen(cert.issuer)).toBe(true)
    expect(Object.isFrozen(accepted)).toBe(true)
  })

  it('reports a client that sent no certificate and negotiated nothing as null and false', async () => {
    const { page, server } = target()
    const listener = await page.net.listenSecure({ port: 8443, cert: 'C', key: 'K' })
    const socket = Object.assign(fakeSocketBridgeResult(), {
      tls: { authorized: false, authorizationError: 'UNABLE_TO_GET_ISSUER_CERT', alpnProtocol: false as const, peerCertificate: null, servername: false as const }
    })

    const accepted = await firstConnection(server, listener, socket)

    expect(accepted).toMatchObject({ authorized: false, authorizationError: 'UNABLE_TO_GET_ISSUER_CERT', alpnProtocol: false, peerCertificate: null, servername: false })
  })

  it('leaves a net.listen connection with no handshake members at all', async () => {
    const { page, server } = target()
    const listener = await page.net.listen({ port: 4001 })

    const accepted = await firstConnection(server, listener, fakeSocketBridgeResult())

    expect(['authorized', 'alpnProtocol', 'peerCertificate', 'servername'].some((name) => name in accepted)).toBe(false)
  })

  it('rejects with a real OrivonError carrying the broker\'s code', async () => {
    const placed: Record<string, unknown> = {}
    const rejection = { name: 'OrivonError', code: 'invalid', message: 'net.listenSecure: cert and key, or pfx, are required' }
    installOrivon({ ...fakeBridge(fakeSocketBridgeResult()), netListenSecure: async () => { throw rejection } }, LIMITS, placed)
    const page = asPage(placed.orivon) as unknown as Page

    const error = await page.net.listenSecure({ port: 8443 }).then(() => undefined, (caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ code: 'invalid', message: rejection.message })
  })
})
