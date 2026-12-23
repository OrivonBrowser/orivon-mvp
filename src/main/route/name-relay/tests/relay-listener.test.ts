// The relay's listener on a real loopback port: a caller without its secret is refused before anything is asked, a CONNECT with it reaches
// the proxy by address, a refusal is counted and logged as a word, and draining lets a tunnel finish.

import { connect as netConnect } from 'node:net'
import type { Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NameRouter } from '../../../../protocols/name-router.js'
import { DIRECT_ROUTE } from '../../../../protocols/route-pace.js'
import { createAskLimit } from '../../ask-limit.js'
import { createFrontCounts } from '../../integration-counts.js'
import { createRelayFailures } from '../relay-failures.js'
import type { RefusalWord } from '../relay-failures.js'
import { startRelayListener } from '../relay-listener.js'
import { LookupRefusal } from '../proxied-lookup.js'
import { setSystemProxyProbe, systemProxyFor } from '../../system-proxy.js'
import type { NameLookup } from '../proxied-lookup.js'
import { closeAll, closeLater, keep, startConnectProxy, startEcho } from '../../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { routeDomains, routeNothing } from '../../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(async () => {
  routeNothing()
  setSystemProxyProbe(undefined)
  await closeAll()
})

const SITE = 'shop.example'
const ADDRESS = '203.0.113.7'

async function connectThrough (port: number, target: string, authorization: string | undefined): Promise<{ status: string, socket: Socket }> {
  const socket = keep(netConnect({ host: '127.0.0.1', port }))
  await new Promise<void>((resolve) => { socket.once('connect', resolve) })
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${authorization === undefined ? '' : `Proxy-Authorization: ${authorization}\r\n`}\r\n`)
  const head = await new Promise<string>((resolve) => {
    let text = ''
    const onData = (chunk: Buffer): void => {
      text += chunk.toString()
      if (text.includes('\r\n\r\n')) { socket.off('data', onData); resolve(text) }
    }
    socket.on('data', onData)
    socket.on('close', () => { resolve(text) })
  })
  return { status: head.split('\r\n')[0] ?? '', socket }
}

async function start (proxyPort: number, lookup: NameLookup, refused: RefusalWord[] = []): Promise<{ port: number, authorization: string, systemAsked: string[], stop: () => Promise<void>, close: () => Promise<void>, failures: ReturnType<typeof createRelayFailures> }> {
  const systemAsked: string[] = []
  const failures = createRelayFailures()
  const listener = await startRelayListener({
    systemAnswer: async (url) => { systemAsked.push(url); return `PROXY 127.0.0.1:${String(proxyPort)}` },
    lookup,
    drop: () => {},
    lookupDirect: async () => [],
    failures,
    onRefused: (word) => { refused.push(word) }
  }, () => {})
  closeLater(listener.close)
  const authorization = `Basic ${Buffer.from(`${listener.username}:${listener.secret}`).toString('base64')}`
  return { port: listener.port, authorization, systemAsked, stop: listener.stop, close: listener.close, failures }
}

describe('the listener', () => {
  it('asks a caller without its secret for it and asks the system, the lookup and the proxy nothing', async () => {
    const proxy = await startConnectProxy({ targets: {} })
    const lookups: string[] = []
    const relay = await start(proxy.port, async (host) => { lookups.push(host); return { addresses: [ADDRESS] } })
    expect((await connectThrough(relay.port, `${SITE}:443`, undefined)).status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect((await connectThrough(relay.port, `${SITE}:443`, 'Basic d3Jvbmc6c2VjcmV0')).status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect([relay.systemAsked, lookups, proxy.seen]).toEqual([[], [], []])
  })

  it('carries a CONNECT to the proxy by address, with the name looked up and never sent', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${ADDRESS}:443`]: echo.port } })
    const relay = await start(proxy.port, async () => ({ addresses: [ADDRESS] }))
    const { status, socket } = await connectThrough(relay.port, `${SITE}:443`, relay.authorization)
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    const echoed = new Promise<string>((resolve) => { socket.once('data', (chunk: Buffer) => { resolve(chunk.toString()) }) })
    socket.write('ping')
    expect(await echoed).toBe('ping')
    expect(relay.systemAsked).toEqual([`https://${SITE}/`])
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${ADDRESS}:443 HTTP/1.1`])
    expect(JSON.stringify(proxy.seen)).not.toContain('shop')
    await relay.close()
  })

  it('answers a refusal with a 502, counts its word, tells the log the word, and notes it for the sheet', async () => {
    const proxy = await startConnectProxy({ targets: {} })
    const refused: RefusalWord[] = []
    const relay = await start(proxy.port, async () => { throw new LookupRefusal('not-found') }, refused)
    const { status } = await connectThrough(relay.port, `${SITE}:443`, relay.authorization)
    expect(status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(refused).toEqual(['not-found'])
    expect(relay.failures.counts()['not-found']).toBe(1)
    expect(relay.failures.reasonFor(SITE, 443)).toBe('not-found')
    await relay.close()
  })

  it('refuses a name the verifier serves with a 403 before asking the system anything', async () => {
    const proxy = await startConnectProxy({ targets: {} })
    const relay = await start(proxy.port, async () => ({ addresses: [ADDRESS] }))
    expect((await connectThrough(relay.port, 'vitalik.eth:443', relay.authorization)).status).toBe('HTTP/1.1 403 Forbidden')
    expect(relay.systemAsked).toEqual([])
    await relay.close()
  })

  it('stops accepting when told to stop, and lets a tunnel in flight finish', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${ADDRESS}:443`]: echo.port } })
    const relay = await start(proxy.port, async () => ({ addresses: [ADDRESS] }))
    const { socket } = await connectThrough(relay.port, `${SITE}:443`, relay.authorization)
    const stopped = relay.stop()
    await expect(new Promise<void>((resolve, reject) => {
      const probe = netConnect({ host: '127.0.0.1', port: relay.port })
      probe.once('connect', () => { probe.destroy(); resolve() })
      probe.once('error', reject)
    })).rejects.toMatchObject({ code: 'ECONNREFUSED' })
    const echoed = new Promise<string>((resolve) => { socket.once('data', (chunk: Buffer) => { resolve(chunk.toString()) }) })
    socket.write('still')
    expect(await echoed).toBe('still')
    socket.destroy()
    await stopped
  })
})

describe('the listener over the system proxy question Orivon asks everywhere', () => {
  it('never puts a name the verifier serves to the session, a script of the system could run it, and asks it about any other host', async () => {
    const proxy = await startConnectProxy({ targets: {} })
    const ordinary: string[] = []
    setSystemProxyProbe(async (url) => { ordinary.push(url); return `PROXY 127.0.0.1:${String(proxy.port)}` })
    const listener = await startRelayListener({ systemAnswer: systemProxyFor, lookup: async () => { throw new LookupRefusal('not-found') }, drop: () => {}, lookupDirect: async () => [], failures: createRelayFailures() }, () => {})
    closeLater(listener.close)
    const authorization = `Basic ${Buffer.from(`${listener.username}:${listener.secret}`).toString('base64')}`
    expect((await connectThrough(listener.port, 'vitalik.eth:443', authorization)).status).toBe('HTTP/1.1 403 Forbidden')
    expect((await connectThrough(listener.port, 'vitalik.eth.:443', authorization)).status).toBe('HTTP/1.1 403 Forbidden')
    expect(ordinary).toEqual([])
    expect((await connectThrough(listener.port, `${SITE}:443`, authorization)).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(ordinary).toEqual([`https://${SITE}/`])
  })

  it('refuses with the word that says the system could not be asked, and sends nothing, where the question is not answered', async () => {
    const proxy = await startConnectProxy({ targets: {} })
    setSystemProxyProbe(async () => { throw new Error('the system proxy cannot be asked') })
    const refused: RefusalWord[] = []
    const listener = await startRelayListener({ systemAnswer: systemProxyFor, lookup: async () => ({ addresses: [ADDRESS] }), drop: () => {}, lookupDirect: async () => [], failures: createRelayFailures(), onRefused: (word) => { refused.push(word) } }, () => {})
    closeLater(listener.close)
    const authorization = `Basic ${Buffer.from(`${listener.username}:${listener.secret}`).toString('base64')}`
    expect((await connectThrough(listener.port, `${SITE}:443`, authorization)).status).toBe('HTTP/1.1 502 Bad Gateway')
    expect(refused).toEqual(['unsure'])
    expect(proxy.seen).toEqual([])
  })

  it('hands a host on the integration path to the integration it was given, which dials with the relay\'s own road', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${ADDRESS}:443`]: echo.port } })
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const counts = createFrontCounts('relay')
    const lookups: string[] = []
    const listener = await startRelayListener({
      systemAnswer: async () => `PROXY 127.0.0.1:${String(proxy.port)}`,
      lookup: async (host) => { lookups.push(host); return { addresses: [ADDRESS] } },
      drop: () => {},
      lookupDirect: async () => [],
      failures: createRelayFailures(),
      integration: {
        router,
        counts,
        pace: DIRECT_ROUTE,
        asks: createAskLimit(),
        open: async (target, route) => await route.dialEngine(target)
      }
    }, () => {})
    closeLater(listener.close)
    const authorization = `Basic ${Buffer.from(`${listener.username}:${listener.secret}`).toString('base64')}`
    const { status } = await connectThrough(listener.port, 'shop.orv:443', authorization)
    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(lookups, 'a name of the engine is looked up through the proxy, as any name the relay carries').toEqual(['shop.orv'])
    expect(proxy.seen.map((seen) => seen.requestLine)).toEqual([`CONNECT ${ADDRESS}:443 HTTP/1.1`])
  })
})
