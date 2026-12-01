// Exercises http/http.ts and http/https.ts themselves -- the module-map
// targets a real `import 'http'`/`import 'https'` resolves to -- rather than
// the shared factory they both wrap (that is http/tests/client.test.ts's
// job). Stubs `globalThis.orivon` the same way a real preload's
// contextBridge surface would install it, so this proves the wiring (which
// capability method each module calls, which port each defaults to) without
// needing a broker or an Electron launch.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeTcpSocket } from '../../tests/support/fake-tcp-socket.js'
import type { Orivon } from '../../../contracts/capability-api.js'

type GlobalWithOrivon = typeof globalThis & { orivon?: Orivon }

function installFakeOrivon (): { connectCalls: Array<{ host: string, port: number }>, connectSecureCalls: Array<{ host: string, port: number }> } {
  const connectCalls: Array<{ host: string, port: number }> = []
  const connectSecureCalls: Array<{ host: string, port: number }> = []
  const fake = createFakeTcpSocket()

  ;(globalThis as GlobalWithOrivon).orivon = {
    net: {
      connect: async (opts: { host: string, port: number }) => { connectCalls.push(opts); return fake.socket },
      connectSecure: async (opts: { host: string, port: number }) => { connectSecureCalls.push(opts); return fake.socket },
      listen: async () => { throw new Error('not used in this test') },
      udpBind: async () => { throw new Error('not used in this test') }
    }
  } as unknown as Orivon

  return { connectCalls, connectSecureCalls }
}

afterEach(() => {
  delete (globalThis as GlobalWithOrivon).orivon
  vi.resetModules()
})

describe('http/http.ts', () => {
  it('routes through orivon.net.connect and defaults to port 80', async () => {
    const { connectCalls } = installFakeOrivon()
    const http = await import('../http.js')
    http.get({ host: 'example.com', path: '/' })
    await vi.waitFor(() => expect(connectCalls).toHaveLength(1))
    expect(connectCalls[0]).toEqual({ host: 'example.com', port: 80, signal: expect.any(AbortSignal) })
  })

  it('exports STATUS_CODES and METHODS as non-empty, both as named and default exports', async () => {
    installFakeOrivon()
    const http = await import('../http.js')
    expect(http.STATUS_CODES[404]).toBe('Not Found')
    expect(http.METHODS).toContain('GET')
    expect(http.default.STATUS_CODES[200]).toBe('OK')
  })

  it('createServer builds an http.Server (a net.Server) without touching orivon until listen()', async () => {
    const http = await import('../http.js')
    const net = await import('../../net/net.js')
    const server = http.createServer((_req, res) => { res.end() })
    expect(server).toBeInstanceOf(http.Server)
    expect(server).toBeInstanceOf(net.Server)
    expect(server.listenerCount('request')).toBe(1)
    expect(http.default.createServer).toBe(http.createServer)
    expect(http.default.Server).toBe(http.Server)
    expect(http.default.ServerResponse).toBe(http.ServerResponse)
    expect(http.default.IncomingMessage).toBe(http.IncomingMessage)
    expect(http.default.OutgoingMessage).toBe(http.OutgoingMessage)
    expect(new http.ServerResponse(new http.IncomingMessage())).toBeInstanceOf(http.OutgoingMessage)
  })

  it('a server\'s listen() surfaces a missing window.orivon as an \'error\' event, never a throw', async () => {
    const http = await import('../http.js')
    const server = http.createServer()
    const error = new Promise<Error>((resolve) => server.once('error', resolve))
    server.listen(0)
    expect((await error).message).toMatch(/window\.orivon/)
  })

  it('exports maxHeaderSize and the header validators as Node does', async () => {
    const http = await import('../http.js')
    expect(http.maxHeaderSize).toBe(16384)
    expect(() => http.validateHeaderName('bad name')).toThrow(expect.objectContaining({ code: 'ERR_INVALID_HTTP_TOKEN' }))
    expect(() => http.validateHeaderValue('x', 'bad\nvalue')).toThrow(expect.objectContaining({ code: 'ERR_INVALID_CHAR' }))
    expect(() => http.validateHeaderName('x-ok')).not.toThrow()
  })

  it('surfaces a clear, named "error" event if window.orivon is absent when a request is attempted', async () => {
    const http = await import('../http.js')
    const req = http.get({ host: 'example.com', path: '/' })
    const error = await new Promise<Error>((resolve) => req.once('error', resolve))
    expect(error.message).toMatch(/window\.orivon/)
  })

  // A135: an unbuilt member read off the default export (a bundled CJS
  // `require('http')`'s own shape) used to be silently absent. A169:
  // reading one is now safe, the same as real absence; only calling it
  // still names the gap.
  it('reading an unbuilt member (setMaxIdleHTTPParsers) on the default export is safe; calling it names the gap instead of leaving it absent', async () => {
    installFakeOrivon()
    const http = (await import('../http.js')).default as unknown as Record<string, () => unknown>
    const { OrivonShimError } = await import('../../errors.js')
    expect(() => http.setMaxIdleHTTPParsers).not.toThrow()
    expect(() => http.setMaxIdleHTTPParsers!()).toThrow(OrivonShimError)
    try {
      http.setMaxIdleHTTPParsers!()
    } catch (error) {
      expect((error as InstanceType<typeof OrivonShimError>).api).toBe('http.setMaxIdleHTTPParsers')
    }
  })

  // `ws` takes a native masking path when `http.websocketMask` is there: a member the Node this shim reports
  // does not have must read `undefined`, as on that Node, never a stand-in a masked frame would call.
  it('reads undefined for websocketMask and websocketUnmask on the default export, the members a library tests for before using', async () => {
    installFakeOrivon()
    const http = (await import('../http.js')).default as unknown as Record<string, unknown>
    expect(http.websocketMask).toBeUndefined()
    expect(http.websocketUnmask).toBeUndefined()
    expect(typeof http.setMaxIdleHTTPParsers).toBe('function')
  })

  it('exports an Agent that can be constructed and subclassed, and a globalAgent that is one', async () => {
    installFakeOrivon()
    const http = await import('../http.js')
    class PoolingAgent extends http.Agent {
      constructor () { super({ keepAlive: true, maxSockets: 4 }) }
    }
    const agent = new PoolingAgent()
    expect(agent.keepAlive).toBe(true)
    expect(agent.maxSockets).toBe(4)
    expect(http.globalAgent).toBeInstanceOf(http.Agent)
    expect(http.default.Agent).toBe(http.Agent)
  })

  it('http.request(\'https://...\') throws ERR_INVALID_PROTOCOL instead of sending plaintext', async () => {
    const { connectCalls } = installFakeOrivon()
    const http = await import('../http.js')
    expect(() => http.request('https://example.com/')).toThrow(expect.objectContaining({ code: 'ERR_INVALID_PROTOCOL' }))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(connectCalls).toHaveLength(0)
  })
})

describe('http/https.ts', () => {
  it('routes through orivon.net.connectSecure and defaults to port 443', async () => {
    const { connectSecureCalls } = installFakeOrivon()
    const https = await import('../https.js')
    https.get({ host: 'example.com', path: '/' })
    await vi.waitFor(() => expect(connectSecureCalls).toHaveLength(1))
    expect(connectSecureCalls[0]).toEqual({ host: 'example.com', port: 443, signal: expect.any(AbortSignal) })
  })

  it('never routes an https request through plain net.connect', async () => {
    const { connectCalls } = installFakeOrivon()
    const https = await import('../https.js')
    https.get({ host: 'example.com', path: '/' })
    await vi.waitFor(() => expect(connectCalls).toHaveLength(0))
    // waitFor above only proves it stays zero for one tick; a longer settle
    // confirms no delayed call sneaks in afterwards.
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(connectCalls).toHaveLength(0)
  })

  it('createServer refuses by name: there is no TLS listener to run a server over', async () => {
    installFakeOrivon()
    const https = await import('../https.js')
    expect(() => https.createServer()).toThrow(/no TLS server/)
    expect(() => https.default.createServer()).toThrow(/no TLS server/)
    const { OrivonShimError } = await import('../../errors.js')
    expect(() => https.createServer()).toThrow(OrivonShimError)
  })

  it('https.Agent extends http.Agent with https defaults', async () => {
    installFakeOrivon()
    const http = await import('../http.js')
    const https = await import('../https.js')
    const agent = new https.Agent()
    expect(agent).toBeInstanceOf(http.Agent)
    expect(agent.defaultPort).toBe(443)
    expect(https.globalAgent.protocol).toBe('https:')
  })

  it('the request\'s socket is a TLSSocket', async () => {
    installFakeOrivon()
    const https = await import('../https.js')
    const req = https.get({ host: 'example.com', path: '/' })
    const socket = await new Promise<{ encrypted?: boolean }>((resolve) => req.once('socket', resolve))
    expect(socket.encrypted).toBe(true)
    req.destroy()
    req.on('error', () => {})
  })

  it('passes the request\'s TLS options to connectSecure', async () => {
    const { connectSecureCalls } = installFakeOrivon()
    const https = await import('../https.js')
    const req = https.get({ host: 'self-signed.example', path: '/', ca: 'PEM', rejectUnauthorized: false })
    req.on('error', () => {})
    await vi.waitFor(() => expect(connectSecureCalls).toHaveLength(1))
    expect(connectSecureCalls[0]).toEqual({ host: 'self-signed.example', port: 443, signal: expect.any(AbortSignal), ca: 'PEM', rejectUnauthorized: false })
    req.destroy()
  })

  it('merges the agent\'s TLS options over the request\'s, as Node does', async () => {
    const { connectSecureCalls } = installFakeOrivon()
    const https = await import('../https.js')
    const agent = new https.Agent({ ca: 'AGENT-PEM', keepAlive: true })
    const req = https.get({ host: 'example.com', path: '/', ca: 'REQUEST-PEM', servername: 'example.com', agent })
    req.on('error', () => {})
    await vi.waitFor(() => expect(connectSecureCalls).toHaveLength(1))
    expect(connectSecureCalls[0]).toEqual({ host: 'example.com', port: 443, signal: expect.any(AbortSignal), ca: 'AGENT-PEM', servername: 'example.com' })
    req.destroy()
  })

  it('sends the Host header\'s name as SNI when it differs from the host, as Node\'s agent does', async () => {
    const { connectSecureCalls } = installFakeOrivon()
    const https = await import('../https.js')
    const named = https.get({ host: '203.0.113.7', path: '/', headers: { Host: 'api.example.com:8443' } })
    const unnamed = https.get({ host: 'api.example.com', path: '/', headers: { Host: '203.0.113.7' } })
    named.on('error', () => {})
    unnamed.on('error', () => {})
    await vi.waitFor(() => expect(connectSecureCalls).toHaveLength(2))
    expect(connectSecureCalls).toContainEqual({ host: '203.0.113.7', port: 443, signal: expect.any(AbortSignal), servername: 'api.example.com' })
    expect(connectSecureCalls).toContainEqual({ host: 'api.example.com', port: 443, signal: expect.any(AbortSignal), servername: '' })
    named.destroy()
    unnamed.destroy()
  })
})
