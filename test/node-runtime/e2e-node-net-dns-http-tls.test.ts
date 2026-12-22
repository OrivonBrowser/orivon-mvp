// What a Node library counts on from the network modules in a bundled app page, one `it` per module: `net`'s address
// values (`isIP`, `BlockList`, `SocketAddress` and the auto-select-family defaults) answer as Node's do; `dns.resolve4`
// answers through the browser's own name resolution while no server is set, with Node's failures and server checks;
// `http.WebSocket` opens, echoes a text message and reports a close with its code and reason, from either end, against a
// WebSocket server in this process; `tls` holds Node's context checks, root certificates, cipher list and defaults; and
// `http2` packs, unpacks and refuses settings as Node does. Every expected value was read off Node 24.11.1. One launch
// runs every case.
//
// The page holds a `tcp.connect` grant for the WebSocket server's loopback port and for two host names. The launch maps
// one of the names to a public address with a host-resolver rule, which only the browser's resolver reads, and the
// other to nothing.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-net-dns-http-tls.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, waitFor } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { DnsResolveResults } from './dns-resolve-entry.js'
import type { Http2SettingsResults } from './http2-settings-entry.js'
import type { WebSocketResults } from './http-websocket-entry.js'
import type { NetAddressResults, Raised } from './net-addresses-entry.js'
import type { TlsContextResults } from './tls-context-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://node-net-dns-http-tls-e2e.orivon.test'
/** A name the launch maps to a public address, and one it maps to nothing: the page holds a grant for each. */
const RESOLVES = 'resolves.dns-e2e.test'
const MISSING = 'missing.dns-e2e.test'
/** The address RESOLVES maps to: a public one, since the browser's answers are filtered of private and loopback addresses. Nothing connects to it. */
const PUBLIC_ADDRESS = '93.184.216.34'

/** What the WebSocket server in this process saw of one connection. */
interface Connection { readonly messages: string[], close?: { readonly code: number, readonly reason: string } }

let app: ElectronApplication | undefined
let wss: WebSocketServer | undefined
const connections: Connection[] = []
const results: {
  net?: NetAddressResults
  dns?: DnsResolveResults
  http?: WebSocketResults
  tls?: TlsContextResults
  http2?: Http2SettingsResults
} = {}

/** The server the page's WebSocket talks to: it echoes a message, and closes the socket on `close:<code>:<reason>`. */
async function startWebSocketServer (): Promise<number> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  wss = server
  server.on('connection', (socket) => {
    const seen: Connection = { messages: [] }
    connections.push(seen)
    socket.on('message', (data, isBinary) => {
      const text = data.toString()
      seen.messages.push(text)
      const closing = /^close:(\d+):(.*)$/.exec(text)
      if (closing !== null) socket.close(Number(closing[1]), closing[2])
      else socket.send(data, { binary: isBinary })
    })
    socket.on('close', (code, reason) => { seen.close = { code, reason: reason.toString() } })
  })
  await new Promise<void>((resolve) => { server.once('listening', resolve) })
  return (server.address() as AddressInfo).port
}

/** One category's results, or the reason the page could not give them, which the category's own `it` reports. */
async function ran<T> (step: () => Promise<T>): Promise<T | { error: string }> {
  return await step().catch((error: unknown) => ({ error: String(error) }))
}

beforeAll(async () => {
  const port = await startWebSocketServer()
  const reaches = [`127.0.0.1:${port}`, `${RESOLVES}:443`, `${MISSING}:443`]
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.node-net-dns-http-tls-e2e',
    name: 'node network modules e2e fixture',
    version: '1.0.0',
    entry: 'index.html',
    assets: ['net.js', 'dns.js', 'http.js', 'tls.js', 'http2.js'],
    capabilities: { net: { tcp: { connect: reaches } } }
  }
  app = await launchElectron({ appPath: '.', args: [`--host-resolver-rules=MAP ${RESOLVES} ${PUBLIC_ADDRESS}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] })
  const scripts = { net: 'net-addresses', dns: 'dns-resolve', http: 'http-websocket', tls: 'tls-context', http2: 'http2-settings' }
  const html = '<!doctype html><html><head><title>node network fixture</title>' +
    Object.keys(scripts).map((name) => `<script src="/${name}.js"></script>`).join('') +
    '</head><body><h1>node network fixture</h1></body></html>'
  const files: Record<string, Uint8Array> = { '/index.html': new TextEncoder().encode(html) }
  for (const [name, entry] of Object.entries(scripts)) {
    files[`/${name}.js`] = await bundleForApp(fileURLToPath(new URL(`./${entry}-entry.ts`, import.meta.url)))
  }
  const served = await serveApp(app, ORIGIN, manifest, 'tcp.connect', files, reaches)
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${ORIGIN}/`, 'node network fixture')
  for (const global of ['netAddressesE2e', 'dnsResolveE2e', 'httpWebSocketE2e', 'tlsContextE2e', 'http2SettingsE2e']) await waitForPageGlobal(view, global)
  await view.evaluate((given: Record<string, unknown>) => { Object.assign(globalThis, given) }, {
    httpWebSocketUrl: `ws://127.0.0.1:${port}/`,
    dnsResolveNames: { resolves: RESOLVES, missing: MISSING }
  })
  results.net = await ran(async () => await evaluateRetrying(view, async () => await (globalThis as unknown as { netAddressesE2e: { run: () => Promise<NetAddressResults> } }).netAddressesE2e.run(), 60_000))
  results.dns = await ran(async () => await evaluateRetrying(view, async () => await (globalThis as unknown as { dnsResolveE2e: { run: () => Promise<DnsResolveResults> } }).dnsResolveE2e.run(), 60_000))
  results.http = await ran(async () => await evaluateRetrying(view, async () => await (globalThis as unknown as { httpWebSocketE2e: { run: () => Promise<WebSocketResults> } }).httpWebSocketE2e.run(), 60_000))
  results.tls = await ran(async () => await evaluateRetrying(view, async () => await (globalThis as unknown as { tlsContextE2e: { run: () => Promise<TlsContextResults> } }).tlsContextE2e.run(), 60_000))
  results.http2 = await ran(async () => await evaluateRetrying(view, async () => await (globalThis as unknown as { http2SettingsE2e: { run: () => Promise<Http2SettingsResults> } }).http2SettingsE2e.run(), 60_000))
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  if (wss !== undefined) await new Promise<void>((resolve) => { for (const client of wss?.clients ?? []) client.terminate(); wss?.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What a throw reads as in the page: the class, Node's `code` and its message. */
const raised = (name: string, code: string, message: string): Raised => ({ threw: true, name, code, message })

it('[app:node-net-ip-blocklist-socketaddress] isIP, isIPv4 and isIPv6 refuse what Node refuses (a leading zero, a bare zone, a bracket, a non-string), a BlockList holds addresses, ranges and subnets of both families and lists its rules newest first, a SocketAddress is made and parsed with Node\'s fields and errors, and the auto-select-family defaults are stored and checked as Node\'s', () => {
  const page = results.net as NetAddressResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.isIp, detail).toEqual({
    '1.2.3.4': [4, true, false],
    '01.2.3.4': [0, false, false],
    '256.1.1.1': [0, false, false],
    '1.2.3': [0, false, false],
    '1.2.3.4.': [0, false, false],
    '::1': [6, false, true],
    'fe80::1%eth0': [6, false, true],
    'fe80::1%': [0, false, false],
    '::ffff:1.2.3.4': [6, false, true],
    '::ffff:01.2.3.4': [0, false, false],
    '1::2::3': [0, false, false],
    '[::1]': [0, false, false],
    '1:2:3:4:5:6:7:8:9': [0, false, false],
    '': [0, false, false],
    '1234 as number': [0, false, false],
    'null as object': [0, false, false]
  })
  expect(page.blockList, detail).toEqual({
    rules: [
      'Subnet: IPv6 2001:db8::/32',
      'Subnet: IPv4 172.16.0.0/12',
      'Range: IPv6 fd00::10-fd00::20',
      'Range: IPv4 192.168.1.10-192.168.1.20',
      'Address: IPv6 ::1',
      'Address: IPv4 10.0.0.1'
    ],
    checks: {
      '10.0.0.1 (ipv4)': true,
      '10.0.0.2 (ipv4)': false,
      '192.168.1.9 (ipv4)': false,
      '192.168.1.10 (ipv4)': true,
      '192.168.1.15 (ipv4)': true,
      '192.168.1.20 (ipv4)': true,
      '192.168.1.21 (ipv4)': false,
      '172.16.5.5 (ipv4)': true,
      '172.32.0.1 (ipv4)': false,
      'fd00::f (ipv6)': false,
      'fd00::10 (ipv6)': true,
      'fd00::18 (ipv6)': true,
      'fd00::20 (ipv6)': true,
      'fd00::21 (ipv6)': false,
      '::1 (ipv6)': true,
      '::2 (ipv6)': false,
      '2001:db8::5 (ipv6)': true,
      '2001:db9::5 (ipv6)': false,
      // An IPv4-mapped address is a different address of the other family, as Node's list takes it.
      '::ffff:10.0.0.1 (ipv4)': false,
      '::ffff:10.0.0.1 (ipv6)': true,
      '10.0.0.1 (ipv6)': false
    },
    socketAddressBlocked: true,
    isBlockList: [true, false]
  })
  expect(page.blockListErrors, detail).toEqual({
    addressNotAnAddress: raised('Error', 'ERR_INVALID_ADDRESS', 'Invalid socket address'),
    addressNotAString: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "address" argument must be of type string. Received type number (5)'),
    subnetPrefixV4: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "prefix" is out of range. It must be >= 0 && <= 32. Received 33'),
    subnetPrefixV6: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "prefix" is out of range. It must be >= 0 && <= 128. Received 129'),
    rangeWithoutEnd: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "end" argument must be of type string. Received undefined'),
    checkNotAString: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "address" argument must be of type string. Received type number (5)')
  })
  expect(page.socketAddress, detail).toEqual({
    made: [
      { address: '1.2.3.4', port: 8080, family: 'ipv4', flowlabel: 0 },
      { address: '127.0.0.1', port: 0, family: 'ipv4', flowlabel: 0 },
      { address: '::1', port: 1, family: 'ipv6', flowlabel: 5 },
      { address: '::', port: 0, family: 'ipv6', flowlabel: 0 }
    ],
    parsed: [
      { address: '1.2.3.4', port: 8080, family: 'ipv4' },
      { address: '::1', port: 443, family: 'ipv6' },
      { address: '1.2.3.4', port: 65535, family: 'ipv4' }
    ],
    unparsable: [true, true],
    json: { address: '1.2.3.4', port: 80, family: 'ipv4', flowlabel: 0 }
  })
  expect(page.socketAddressErrors, detail).toEqual({
    notAnAddress: raised('Error', 'ERR_INVALID_ADDRESS', 'Invalid socket address'),
    portTooBig: raised('RangeError', 'ERR_SOCKET_BAD_PORT', 'options.port should be >= 0 and < 65536. Received type number (65536).'),
    badFamilyName: raised('TypeError', 'ERR_INVALID_ARG_VALUE', 'The property \'options.family\' is invalid. Received \'x\''),
    familyNumber: raised('TypeError', 'ERR_INVALID_ARG_VALUE', 'The property \'options.family\' is invalid. Received 4'),
    optionsNotAnObject: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "options" argument must be of type object. Received type number (5)')
  })
  expect(page.autoSelectFamily, detail).toEqual({
    defaults: { enabled: true, attemptTimeout: 250 },
    afterSet: { enabled: false, attemptTimeout: 500 },
    clampedTimeout: 10,
    errors: {
      enabledNotBoolean: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "value" argument must be of type boolean. Received type number (1)'),
      timeoutNotANumber: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "value" argument must be of type number. Received type string (\'5\')'),
      timeoutZero: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "value" is out of range. It must be >= 1 && <= 2147483647. Received 0'),
      timeoutNegative: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "value" is out of range. It must be >= 1 && <= 2147483647. Received -1'),
      timeoutFraction: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "value" is out of range. It must be an integer. Received 1.5'),
      timeoutNaN: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "value" is out of range. It must be an integer. Received NaN')
    },
    restored: { enabled: true, attemptTimeout: 250 }
  })
})

it('[app:node-dns-resolve4-browser-resolution] with no server set, dns.resolve4, dns.resolve and dns.promises.resolve4 answer a name through the browser\'s own name resolution, a name that does not exist fails ENOTFOUND worded queryA ENOTFOUND <host>, a Resolver starts with no server and checks setServers as Node\'s does, and the resolver\'s constants and result order are Node\'s', () => {
  const page = results.dns as DnsResolveResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.resolved, detail).toEqual({
    callback: [PUBLIC_ADDRESS],
    promise: [PUBLIC_ADDRESS],
    // The browser's answer has no time to live, so none is claimed.
    withTtl: [{ address: PUBLIC_ADDRESS, ttl: 0 }],
    resolveNoType: [PUBLIC_ADDRESS],
    resolveA: [PUBLIC_ADDRESS],
    resolveCallback: [PUBLIC_ADDRESS],
    resolveCallbackA: [PUBLIC_ADDRESS]
  })
  const missing = { name: 'Error', code: 'ENOTFOUND', syscall: 'queryA', hostname: MISSING, message: `queryA ENOTFOUND ${MISSING}` }
  expect(page.failures, detail).toEqual({
    missingCallback: missing,
    missingPromise: missing,
    // A name that exists with no address of the family asked for.
    noAddressOfFamily: { name: 'Error', code: 'ENODATA', syscall: 'queryAaaa', hostname: RESOLVES, message: `queryAaaa ENODATA ${RESOLVES}` }
  })
  expect(page.argumentErrors, detail).toEqual({
    nameNotAString: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "name" argument must be of type string. Received type number (5)'),
    noCallback: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "callback" argument must be of type function. Received undefined'),
    callbackNotAFunction: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "callback" argument must be of type function. Received type number (5)')
  })
  expect(page.servers, detail).toEqual({
    // A page cannot read the computer's resolver list, so a resolver starts with none where Node's starts with the system's.
    moduleDefault: [],
    resolverDefault: [],
    accepted: ['1.2.3.4', '1.2.3.4:5353', '[2001:db8::1]:54', '2001:db8::2'],
    emptied: [],
    keptAfterRefusal: ['9.9.9.9'],
    errors: {
      notAnAddress: raised('TypeError', 'ERR_INVALID_IP_ADDRESS', 'Invalid IP address: nope'),
      portNotANumber: raised('TypeError', 'ERR_INVALID_IP_ADDRESS', 'Invalid IP address: 1.2.3.4:abc'),
      listNotAnArray: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "servers" argument must be an instance of Array. Received type string (\'1.2.3.4\')'),
      entryNotAString: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "servers[0]" argument must be of type string. Received type number (5)')
    }
  })
  expect(page.order, detail).toEqual({
    initial: 'verbatim',
    error: raised('TypeError', 'ERR_INVALID_ARG_VALUE', 'The argument \'dnsOrder\' must be one of: \'verbatim\', \'ipv4first\', \'ipv6first\'. Received \'x\'')
  })
  expect(page.constants, detail).toEqual({
    NODATA: 'ENODATA', NOTFOUND: 'ENOTFOUND', TIMEOUT: 'ETIMEOUT', CONNREFUSED: 'ECONNREFUSED', SERVFAIL: 'ESERVFAIL', REFUSED: 'EREFUSED', CANCELLED: 'ECANCELLED',
    ADDRCONFIG: 32, V4MAPPED: 8, ALL: 16
  })
})

it('[app:node-http-websocket-echo-and-close] http.WebSocket connects to a WebSocket server on a granted loopback port, sends a text message, gets its echo as a MessageEvent, and reports a close with its code and reason as a CloseEvent whether the page or the server ended the socket; http.CloseEvent and http.MessageEvent are the page\'s own; setMaxIdleHTTPParsers checks its argument', async () => {
  const page = results.http as WebSocketResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.identities, detail).toEqual({ closeEvent: true, messageEvent: true, states: [0, 1, 2, 3] })
  const echo = page.echo as Exclude<WebSocketResults['echo'], undefined>
  expect(echo, detail).toMatchObject({
    stateBefore: 0,
    stateOpen: 1,
    stateClosed: 3,
    protocol: '',
    extensions: '',
    message: { type: 'message', data: 'hello orivon', isMessageEvent: true },
    closing: { type: 'close', code: 4001, reason: 'done here', wasClean: true, isCloseEvent: true }
  })
  expect(page.serverClose, detail).toEqual({
    stateClosed: 3,
    closing: { type: 'close', code: 4002, reason: 'server says bye', wasClean: true, isCloseEvent: true }
  })
  // What the server saw is what crossed the wire: the same text, then the close from either end. A client that answers a close
  // echoes its code and no reason, as Node's does.
  expect(await waitFor(() => connections.length === 2 && connections.every((connection) => connection.close !== undefined), 10_000), JSON.stringify(connections)).toBe(true)
  expect(connections).toEqual([
    { messages: ['hello orivon'], close: { code: 4001, reason: 'done here' } },
    { messages: ['close:4002:server says bye'], close: { code: 4002, reason: '' } }
  ])
  expect(page.idleParsers, detail).toEqual({
    five: { threw: false },
    zero: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "max" is out of range. It must be >= 1 && <= 9007199254740991. Received 0'),
    negative: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "max" is out of range. It must be >= 1 && <= 9007199254740991. Received -1'),
    string: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "max" argument must be of type number. Received type string (\'5\')'),
    fraction: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The value of "max" is out of range. It must be an integer. Received 1.5')
  })
})

it('[app:node-tls-context-roots-and-ciphers] tls.createSecureContext returns a SecureContext and refuses a version, cipher, ca, key or cert of the wrong kind with Node\'s codes; rootCertificates and getCACertificates(\'bundled\') are Node\'s 146 frozen roots; getCiphers is Node\'s list; the default versions are TLSv1.2 and TLSv1.3; convertALPNProtocols length-prefixes protocol names; setDefaultCACertificates refuses what Node refuses', () => {
  const page = results.tls as TlsContextResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.contexts, detail).toEqual({ constructorName: 'SecureContext', isSecureContext: true, hasContext: true, withOptionsIsSecureContext: true })
  expect(page.contextErrors, detail).toEqual({
    minVersionUnknown: raised('TypeError', 'ERR_TLS_INVALID_PROTOCOL_VERSION', '"TLSv1.9" is not a valid minimum TLS protocol version'),
    minVersionNotAString: raised('TypeError', 'ERR_TLS_INVALID_PROTOCOL_VERSION', '5 is not a valid minimum TLS protocol version'),
    maxVersionUnknown: raised('TypeError', 'ERR_TLS_INVALID_PROTOCOL_VERSION', '"x" is not a valid maximum TLS protocol version'),
    ciphersNotAString: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "options.ciphers" property must be of type string. Received type number (5)'),
    caNotText: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "options.ca" property must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (5)'),
    keyNotText: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "options.key" property must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (5)'),
    certNotText: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "options.cert" property must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (5)'),
    optionsNotAnObject: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "options" argument must be of type object. Received type number (5)')
  })
  expect(page.rootCertificates, detail).toEqual({
    isArray: true,
    frozen: true,
    length: 146,
    allPemStrings: true,
    // The bundled list's whole text, and the start of its first and last certificates, tell Node's list from another of the same length.
    textLength: 218754,
    first: '-----BEGIN CERTIFICATE-----\nMIIEkTCCA3mgAwIBAgIERWtQVDANBgkqhkiG9w0BAQUFADCBsDEL',
    last: '-----BEGIN CERTIFICATE-----\nMIIFkzCCA3ugAwIBAgIUQ/oMX04bgBhE79G0TzUfRPSA7cswDQYJ'
  })
  expect(page.caCertificates, detail).toEqual({
    bundled: { length: 146, frozen: true, sameAsRootCertificates: true },
    defaultLength: 146,
    extraLength: 0,
    // Orivon's: a page cannot read the system's store, so the list is empty where Node's holds the system's roots.
    systemLength: 0,
    errors: {
      unknownType: raised('TypeError', 'ERR_INVALID_ARG_VALUE', 'The argument \'type\' is invalid. Received \'nope\''),
      typeNotAString: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "type" argument must be of type string. Received type number (5)')
    }
  })
  expect(page.ciphers, detail).toEqual({
    length: 62,
    first: ['aes128-gcm-sha256', 'aes128-sha', 'aes128-sha256'],
    last: ['tls_aes_128_gcm_sha256', 'tls_aes_256_gcm_sha384', 'tls_chacha20_poly1305_sha256'],
    lowerCase: true,
    sorted: true,
    fresh: true,
    hasTls13Gcm: true
  })
  expect(page.defaults, detail).toEqual({ minVersion: 'TLSv1.2', maxVersion: 'TLSv1.3', ecdhCurve: 'auto', renegotiationLimit: 3, renegotiationWindow: 600 })
  expect(page.alpn, detail).toEqual({
    // `h2` and `http/1.1`, each after its length.
    fromNames: { bytes: [2, 104, 50, 8, 104, 116, 116, 112, 47, 49, 46, 49], className: 'Buffer' },
    fromView: { bytes: [2, 104, 50], className: 'Buffer' },
    returned: 'undefined',
    leftAlone: [],
    errors: {
      entryNotText: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "string" argument must be of type string or an instance of Buffer or ArrayBuffer. Received type number (5)'),
      nameTooLong: raised('RangeError', 'ERR_OUT_OF_RANGE', 'The byte length of the protocol at index 0 exceeds the maximum length. It must be <= 255. Received 256')
    }
  })
  expect(page.setDefault, detail).toEqual({
    errors: {
      notAnArray: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "certs" argument must be an instance of Array. Received type string (\'x\')'),
      entryNotText: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "certs[0]" argument must be of type string or an instance of ArrayBufferView. Received type number (5)'),
      noCertificateInText: raised('Error', 'ERR_CRYPTO_OPERATION_FAILED', 'No valid certificates found in the provided array')
    },
    defaultLengthAfter: 146
  })
})

it('[app:node-http2-settings-pack-and-unpack] http2.getDefaultSettings, getPackedSettings and getUnpackedSettings answer as Node\'s do: the default settings, the same 42 bytes for a fixed set, a round trip through them, a custom setting by its number, and Node\'s error for a value or a length that cannot be a setting', () => {
  const page = results.http2 as Http2SettingsResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.defaults, detail).toEqual({
    headerTableSize: 4096,
    enablePush: true,
    initialWindowSize: 65535,
    maxFrameSize: 16384,
    maxConcurrentStreams: 4294967295,
    maxHeaderSize: 65535,
    maxHeaderListSize: 65535,
    enableConnectProtocol: false
  })
  expect(page.packed, detail).toEqual({
    className: 'Buffer',
    length: 42,
    // Seven six-byte entries: a two-byte identifier and a four-byte value, in the order of the identifiers.
    hex: '000100002000000200000000000300000064000400100000000500008000000600010000000800000001',
    empty: '',
    single: '000200000001',
    custom: '000a00000005'
  })
  expect(page.unpacked, detail).toEqual({
    roundTrip: {
      headerTableSize: 8192,
      enablePush: false,
      maxConcurrentStreams: 100,
      initialWindowSize: 1048576,
      maxFrameSize: 32768,
      maxHeaderSize: 65536,
      maxHeaderListSize: 65536,
      enableConnectProtocol: true
    },
    fromView: { maxConcurrentStreams: 100 },
    unknownSetting: { customSettings: { 99: 1 } },
    nothing: {}
  })
  expect(page.errors, detail).toEqual({
    frameSizeBelowTheMinimum: raised('RangeError', 'ERR_HTTP2_INVALID_SETTING_VALUE', 'Invalid value for setting "maxFrameSize": 100'),
    enablePushNotABoolean: raised('TypeError', 'ERR_HTTP2_INVALID_SETTING_VALUE', 'Invalid value for setting "enablePush": 1'),
    headerTableSizeNegative: raised('RangeError', 'ERR_HTTP2_INVALID_SETTING_VALUE', 'Invalid value for setting "headerTableSize": -1'),
    connectProtocolNotABoolean: raised('TypeError', 'ERR_HTTP2_INVALID_SETTING_VALUE', 'Invalid value for setting "enableConnectProtocol": y'),
    settingsNotAnObject: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "settings" argument must be of type object. Received type number (5)'),
    lengthNotAMultipleOfSix: raised('RangeError', 'ERR_HTTP2_INVALID_PACKED_SETTINGS_LENGTH', 'Packed settings length must be a multiple of six'),
    unpackNotABuffer: raised('TypeError', 'ERR_INVALID_ARG_TYPE', 'The "buf" argument must be an instance of Buffer or TypedArray. Received type string (\'x\')')
  })
  expect(page.constants, detail).toEqual({ statusHeader: ':status', ok: 200, maxFrameSizeSetting: 5, sensitiveHeaders: 'symbol' })
})
