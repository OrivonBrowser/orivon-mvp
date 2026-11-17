// The front's part of a refused site: what a proxy answered to a CONNECT is told to the note the sheet over the tab reads, and the word that note keeps reaches the sheet's
// own words, and a plain http page the proxy refused is the front's own page naming the site. The proxy is the SOCKS5 fixture, which answers each connection with the reply code
// it was given; nothing here looks at a real site.

import { createServer as createHttpServer, request as httpRequest } from 'node:http'
import { connect as netConnect, createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createSocks5Provider, SOCKS5_REPLY } from '../../../broker/route/socks5.js'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture, Socks5FixtureOptions } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { loadErrorText } from '../../sad-tab/load-error-text.js'
import { bridgeSheetWordFor, setBridgeSheetSource } from '../bridge/bridge-sheet.js'
import { FRONT_ANSWER_HEADER, NOT_CARRIED_PAGE, refusalPage, setReplyNote, startRouteFront } from '../front.js'
import type { RouteFront } from '../front.js'
import { createSiteRefusals, SITE_REFUSAL_TITLE, siteRefusalSentence } from '../site-refusals.js'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  setReplyNote(undefined)
  setBridgeSheetSource(undefined)
  while (cleanups.length > 0) await cleanups.pop()?.()
})

async function proxy (options: Socks5FixtureOptions): Promise<Socks5Fixture> {
  const fixture = await startSocks5Fixture(options)
  cleanups.push(async () => { await fixture.close() })
  return fixture
}

/** A front whose route is the SOCKS5 proxy at `at`, as a tab on the person's own proxy is given. */
async function frontOver (at: { host: string, port: number }): Promise<RouteFront> {
  const started = await startRouteFront({ provider: () => createSocks5Provider({ host: at.host, port: at.port }) })
  cleanups.push(async () => { await started.close() })
  return started
}

async function echoServer (): Promise<number> {
  const open = new Set<Socket>()
  const server: Server = createTcpServer((socket) => { open.add(socket); socket.on('close', () => open.delete(socket)); socket.on('error', () => {}); socket.on('data', (chunk) => socket.write(chunk)) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  cleanups.push(async () => {
    for (const socket of open) socket.destroy()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  })
  return (server.address() as AddressInfo).port
}

/** What the front answers a CONNECT for `target` with, as a browser sends it. */
async function connectThrough (f: RouteFront, target: string): Promise<string> {
  const socket = netConnect({ host: '127.0.0.1', port: f.port })
  cleanups.push(() => { socket.destroy() })
  await new Promise<void>((resolve) => { socket.once('connect', resolve) })
  const authorization = `Basic ${Buffer.from(`${f.username}:${f.secret}`).toString('base64')}`
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: ${authorization}\r\n\r\n`)
  const head = await new Promise<string>((resolve) => {
    let text = ''
    socket.on('data', (chunk: Buffer) => { text += chunk.toString(); if (text.includes('\r\n\r\n')) resolve(text) })
    socket.on('close', () => { resolve(text) })
  })
  return head.split('\r\n')[0] ?? ''
}

type Told = readonly [string, number | undefined]

function told (): Told[] {
  const seen: Told[] = []
  setReplyNote((host, port, reply) => { seen.push([`${host}:${String(port)}`, reply]) })
  return seen
}

describe('what the front tells the note when the route refused a connection', () => {
  it.each(Object.entries(SOCKS5_REPLY))('is the reply code of a proxy that answered %s, with the host and port the browser asked for', async (_name, code) => {
    const seen = told()
    const f = await frontOver(await proxy({ connectReply: code }))
    expect(await connectThrough(f, 'shop.example:443')).toBe('HTTP/1.1 502 Bad Gateway')
    expect(seen).toEqual([['shop.example:443', code]])
  })

  it('is no reply when the proxy could not be used at all, so a word from before is not left standing for a failure that is not the site\'s', async () => {
    const seen = told()
    const gone = await proxy({})
    await gone.close()
    const f = await frontOver(gone)
    expect(await connectThrough(f, 'shop.example:443')).toBe('HTTP/1.1 502 Bad Gateway')
    expect(seen).toEqual([['shop.example:443', undefined]])
  })

  it('is no reply when the route carried the connection', async () => {
    const seen = told()
    const target = await echoServer()
    const f = await frontOver(await proxy({ names: { 'open.example:443': { host: '127.0.0.1', port: target } } }))
    expect(await connectThrough(f, 'open.example:443')).toBe('HTTP/1.1 200 Connection Established')
    expect(seen).toEqual([['open.example:443', undefined]])
  })

  it('refuses just the same when no note is set', async () => {
    const f = await frontOver(await proxy({ connectReply: SOCKS5_REPLY.ConnectionRefused }))
    expect(await connectThrough(f, 'shop.example:443')).toBe('HTTP/1.1 502 Bad Gateway')
  })
})

describe('the word a refused site is given on the sheet over the tab', () => {
  /** The wiring the route subsystem makes: the front's note into the memory, the memory into what the sheet asks for a session that is on no front of Orivon's own. */
  function wired (): void {
    const sites = createSiteRefusals()
    setReplyNote(sites.note)
    setBridgeSheetSource({ reasonFor: sites.reasonFor, onBridge: () => false })
  }

  it('says the site refused the connection for "connection refused", and the tunnel could not reach it for a network, a host or a time that did not answer, each only for the host and port refused', async () => {
    wired()
    const f = await frontOver(await proxy({ connectReplies: { 'closed.example:443': SOCKS5_REPLY.ConnectionRefused, 'far.example:443': SOCKS5_REPLY.HostUnreachable, 'cold.example:443': SOCKS5_REPLY.TTLExpired, 'down.example:443': SOCKS5_REPLY.NetworkUnreachable }, connectReply: SOCKS5_REPLY.NotAllowed }))
    for (const host of ['closed', 'far', 'cold', 'down', 'barred']) expect(await connectThrough(f, `${host}.example:443`)).toBe('HTTP/1.1 502 Bad Gateway')

    const session = {}
    const closed = bridgeSheetWordFor(session, 'https://closed.example/', -111)
    expect(closed).toBe('site-refused')
    expect(loadErrorText(-111, undefined, undefined, closed).body).toContain('the site refused the connection')
    expect(loadErrorText(-111, undefined, undefined, closed).body).toContain('open the address with http:// in front')
    for (const host of ['far', 'cold', 'down']) {
      const word = bridgeSheetWordFor(session, `https://${host}.example/`, -111)
      expect(word, host).toBe('site-unreachable')
      expect(loadErrorText(-111, undefined, undefined, word).body, host).toBe('The tunnel could not reach this site. It may be down, or the address may have a typing mistake.')
    }
    expect(bridgeSheetWordFor(session, 'https://closed.example:8443/', -111), 'the proxy was asked about port 443 only').toBeUndefined()
  })

  it('keeps the tunnel\'s own words for every other reply and every other failure', async () => {
    wired()
    const f = await frontOver(await proxy({ connectReply: SOCKS5_REPLY.NotAllowed }))
    expect(await connectThrough(f, 'barred.example:443')).toBe('HTTP/1.1 502 Bad Gateway')
    const word = bridgeSheetWordFor({}, 'https://barred.example/', -111)
    expect(word).toBeUndefined()
    expect(loadErrorText(-111, undefined, undefined, word)).toEqual(loadErrorText(-111))
    expect(loadErrorText(-111).body).toContain('The tunnel did not carry this page')
  })

  it('names the site\'s word for a load that failed with the tunnel\'s code only, never for another code', async () => {
    wired()
    const f = await frontOver(await proxy({ connectReply: SOCKS5_REPLY.ConnectionRefused }))
    expect(await connectThrough(f, 'closed.example:443')).toBe('HTTP/1.1 502 Bad Gateway')
    for (const code of [-111, -130]) expect(bridgeSheetWordFor({}, 'https://closed.example/', code), String(code)).toBe('site-refused')
    for (const code of [-102, -105, -118]) expect(bridgeSheetWordFor({}, 'https://closed.example/', code), String(code)).toBeUndefined()
  })
})

/** What the front answers a plain http request for `url` with, as a browser sends it to a proxy. */
async function plainThrough (f: RouteFront, url: string): Promise<{ status: number, headers: Record<string, string | string[] | undefined>, body: string }> {
  const authorization = `Basic ${Buffer.from(`${f.username}:${f.secret}`).toString('base64')}`
  return await new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: f.port, path: url, headers: { host: new URL(url).host, 'proxy-authorization': authorization } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }) })
    })
    req.on('error', reject)
    req.end()
  })
}

describe('the page a plain http request is answered with when the proxy refused the site', () => {
  it('names the site and not the tunnel for a reply that says the site refused or could not be reached, in the front\'s own answer', async () => {
    const f = await frontOver(await proxy({ connectReplies: { 'closed.example:80': SOCKS5_REPLY.ConnectionRefused, 'far.example:80': SOCKS5_REPLY.HostUnreachable, 'down.example:80': SOCKS5_REPLY.NetworkUnreachable, 'cold.example:80': SOCKS5_REPLY.TTLExpired } }))
    const refused = await plainThrough(f, 'http://closed.example/')
    expect(refused.status).toBe(502)
    expect(refused.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(refused.headers[FRONT_ANSWER_HEADER], 'discovery reads this as Orivon\'s own answer and records nothing').toBe('answer')
    expect(refused.body).toBe(refusalPage('The tunnel tried to reach this site, and the site refused the connection.', 'This site can\'t be reached'))
    expect(refused.body).toContain('<title>This site can&#39;t be reached</title>')
    expect(refused.body, 'the page is already over plain http').not.toContain('http:// in front')
    expect(refused.body).not.toContain('did not carry')
    expect(Number(refused.headers['content-length'])).toBe(Buffer.byteLength(refused.body))
    for (const host of ['far', 'down', 'cold']) {
      const answer = await plainThrough(f, `http://${host}.example/`)
      expect(answer.status, host).toBe(502)
      expect(answer.headers[FRONT_ANSWER_HEADER], host).toBe('answer')
      expect(answer.body, host).toBe(refusalPage('The tunnel could not reach this site. It may be down, or the address may have a typing mistake.', 'This site can\'t be reached'))
    }
  })

  it('says the same as the sheet for the https load of the same site, except the way in over plain http, which a page already on plain http has taken', () => {
    expect(SITE_REFUSAL_TITLE).toBe('This site can\'t be reached')
    expect(siteRefusalSentence('site-refused', true)).toBe('The tunnel tried to reach this site, and the site refused the connection.')
    expect(siteRefusalSentence('site-refused')).toContain(siteRefusalSentence('site-refused', true))
    expect(siteRefusalSentence('site-unreachable', true)).toBe(siteRefusalSentence('site-unreachable'))
  })

  it('keeps the tunnel\'s own page for a reply that says nothing of the site, and for a proxy that could not be used', async () => {
    for (const reply of [SOCKS5_REPLY.Failure, SOCKS5_REPLY.NotAllowed, SOCKS5_REPLY.CommandNotSupported, SOCKS5_REPLY.AddressNotSupported]) {
      const answer = await plainThrough(await frontOver(await proxy({ connectReply: reply })), 'http://barred.example/')
      expect(answer.status, String(reply)).toBe(502)
      expect(answer.body, String(reply)).toBe(NOT_CARRIED_PAGE)
      expect(answer.headers[FRONT_ANSWER_HEADER], String(reply)).toBe('answer')
    }
    const gone = await proxy({})
    await gone.close()
    expect((await plainThrough(await frontOver(gone), 'http://closed.example/')).body, 'no proxy to answer').toBe(NOT_CARRIED_PAGE)
  })

  it('names the site for the host and port asked, and no other: a refusal of port 443 says nothing of the page over plain http, which the proxy carries', async () => {
    const site = createHttpServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('the site\'s own page') })
    await new Promise<void>((resolve) => { site.listen(0, '127.0.0.1', resolve) })
    cleanups.push(async () => {
      site.closeAllConnections()
      await new Promise<void>((resolve) => { site.close(() => { resolve() }) })
    })
    const f = await frontOver(await proxy({ connectReplies: { 'closed.example:443': SOCKS5_REPLY.ConnectionRefused }, names: { 'closed.example:80': { host: '127.0.0.1', port: (site.address() as AddressInfo).port } } }))
    const answer = await plainThrough(f, 'http://closed.example/')
    expect(answer.status).toBe(200)
    expect(answer.body).toBe('the site\'s own page')
    expect(answer.headers[FRONT_ANSWER_HEADER], 'an answer forwarded from the route never carries the mark').toBeUndefined()
  })
})
