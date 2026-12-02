// A program that serves TLS to others: `orivon.net.listenSecure` under a `tcp.listen.local` grant. The broker terminates
// TLS with the app's own certificate and key and hands the page plaintext, one connection per read, each carrying what its
// handshake established (ADR-0120). This drives the whole path through the real shell, with real certificates made at run
// time and real TLS clients that are Node's own `tls.connect`: the page's call, the preload, the control channel, the
// broker's grant check, the TLS server in the broker's process, and the bug report that lists the listener.
//
// A connection whose handshake fails never reaches the page, so those cases watch an absence: they wait for the positive
// signal (the client's own socket closing, a later good connection arriving) and read what the page saw once, after it.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-tls-listener.test.ts
import { connect as netConnect } from 'node:net'
import { fileURLToPath } from 'node:url'
import { connect as tlsConnect } from 'node:tls'
import type { ConnectionOptions } from 'node:tls'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { generateClientCertFixture, generateCostlyPfxFixture, generateSelfSignedFixture, generateTlsFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import type { ClientCertFixture, CostlyPfxFixture, TlsFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import { appManifest, grantApp, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { Listened, ListenOptions, Seen } from './tls-listener-entry.js'
import { waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { bundleForApp } from '../node-runtime/pinned-app.js'

const LISTEN_RANGE = '47600-47699'
const RANGE_LOW = 47600
const RANGE_HIGH = 47699
const CLIENT_TIMEOUT_MS = 15_000

let server: TlsFixture
let clients: ClientCertFixture
/** A bundle that takes the runtime well over the broker's deadline to open: its cost is in its iteration count, not its 2.5 KB. */
let costly: CostlyPfxFixture
let appServer: AppServer
let app: ElectronApplication
let chrome: Page
let view: Page

beforeAll(async () => {
  server = generateTlsFixture()
  clients = generateClientCertFixture()
  costly = generateCostlyPfxFixture(4_000_000)
  const script = new TextDecoder().decode(await bundleForApp(fileURLToPath(new URL('./tls-listener-entry.ts', import.meta.url))))
  appServer = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>tls listener</title><body><script src="/app.js"></script></body>' },
    '/app.js': { type: 'text/javascript', body: script }
  })
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await grantApp(app, appServer.origin, appManifest('tls-listener', { net: { tcp: { listen: { local: [LISTEN_RANGE] } } } }), [{ capability: 'tcp.listen.local', patterns: [LISTEN_RANGE] }])
  view = await visit(app, chrome, `${appServer.origin}/`)
  await waitForPageGlobal(view, 'tlsListenerE2e')
}, 180_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  await appServer.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Entry {
  readonly listen: Listened
  readonly seen: readonly Seen[]
  readonly close: undefined
}

/** Calls `name` on the entry the page's script exposes. The entry runs in the page, so its calls to `window.orivon` carry the page's own frames. */
async function call<K extends keyof Entry> (name: K, ...args: readonly unknown[]): Promise<Entry[K]> {
  return await view.evaluate(async ({ method, values }) => {
    const entry = (globalThis as unknown as { tlsListenerE2e: Record<string, (...a: unknown[]) => Promise<unknown>> }).tlsListenerE2e
    return await (entry[method] as (...a: unknown[]) => Promise<unknown>)(...values)
  }, { method: name, values: [...args] }) as Entry[K]
}

/** A listener the page opened, or the test fails with why it did not. */
async function open (options: ListenOptions): Promise<{ readonly id: number, readonly port: number }> {
  const listened = await call('listen', { port: 0, ...options })
  if (!listened.ok) throw new Error(`listenSecure was refused: ${JSON.stringify(listened)}`)
  return listened
}

/** Opens a listener with `options`, runs `body`, and closes the listener whatever happens, so the next case starts from none. */
async function withListener (options: ListenOptions, body: (listener: { readonly id: number, readonly port: number }) => Promise<void>): Promise<void> {
  const listener = await open(options)
  try {
    await body(listener)
  } finally {
    await call('close', listener.id)
  }
}

/** The connections the listener handed the page, once at least `count` have arrived. */
async function seenAtLeast (id: number, count: number): Promise<readonly Seen[]> {
  let last: readonly Seen[] = []
  expect(await waitFor(async () => { last = await call('seen', id); return last.length >= count }, CLIENT_TIMEOUT_MS), `${String(count)} connections, saw ${JSON.stringify(last)}`).toBe(true)
  return last
}

/** What a TLS client saw of one connection to the listener, once its socket closed. */
interface Dialed {
  readonly secure: boolean
  readonly text: string
  readonly error?: string
  readonly authorized?: boolean
  readonly alpnProtocol?: string | false
  readonly serverCommonName?: string
  /** Whether the runtime resumed an earlier session for this connection, and the ticket this connection was given. */
  readonly reused?: boolean
  readonly session?: Buffer
}

/** Node's own `tls.connect` to the listener, trusting the test CA and naming `localhost`; it sends `send` once the handshake finishes. */
async function dial (port: number, options: ConnectionOptions = {}, send = 'hello over tls'): Promise<Dialed> {
  return await new Promise<Dialed>((resolve) => {
    let seen: Dialed = { secure: false, text: '' }
    const socket = tlsConnect({ host: '127.0.0.1', port, servername: 'localhost', ca: server.caCert, ...options })
    const timer = setTimeout(() => { seen = { ...seen, error: 'TEST_TIMEOUT' }; socket.destroy() }, CLIENT_TIMEOUT_MS)
    socket.setEncoding('utf8')
    socket.on('secureConnect', () => {
      const name = socket.getPeerCertificate().subject.CN
      seen = { ...seen, secure: true, authorized: socket.authorized, reused: socket.isSessionReused(), alpnProtocol: socket.alpnProtocol ?? false, ...(typeof name === 'string' ? { serverCommonName: name } : {}) }
      socket.write(send)
    })
    socket.on('session', (session: Buffer) => { seen = { ...seen, session } })
    socket.on('data', (chunk: string) => { seen = { ...seen, text: seen.text + chunk } })
    socket.on('error', (error: Error & { code?: string }) => { seen = { ...seen, error: error.code ?? error.message } })
    socket.on('close', () => { clearTimeout(timer); resolve(seen) })
  })
}

/** Plain TCP to the TLS port: sends `bytes`, and resolves when the broker has closed the connection. The socket is read, since Node notices a peer's reset only while it reads. */
async function dialPlain (port: number, bytes: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = netConnect({ host: '127.0.0.1', port })
    const timer = setTimeout(() => { socket.destroy(); reject(new Error(`the connection was never closed: ${JSON.stringify(bytes.slice(0, 20))}`)) }, CLIENT_TIMEOUT_MS)
    socket.on('error', () => {})
    socket.on('close', () => { clearTimeout(timer); resolve() })
    socket.resume()
    socket.write(bytes)
  })
}

/** What the report says of one listener. */
interface ReportedListener {
  readonly port: number
  readonly scope: string
  readonly subject: string
  readonly validTo: string
  readonly handshakesFailed: number
  readonly lastErrorCode: string
}

interface ReportRead {
  readonly listeners: readonly ReportedListener[]
  /** Everything the person would copy or send, as the page shows it. */
  readonly text: string
}

/** The shell's own command, as the menu and the shortcut run it. */
async function runCommand (id: string): Promise<void> {
  await chrome.evaluate((command) => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand(command) }, id)
}

const reportPageOpen = (): Page | undefined => app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed())

/**
 * One look at orivon://report, on a page of its own: the form takes its diagnostics once, when it asks for its state,
 * and keeps them for that page, so a listener opened or a handshake failed since would not show on a page already open.
 * The page is closed after the look, which also leaves the next one a fresh page.
 */
async function lookAtReport (): Promise<ReportRead> {
  await runCommand('report.open')
  expect(await waitFor(() => reportPageOpen() !== undefined), 'orivon://report did not open').toBe(true)
  const page = reportPageOpen() as Page
  await page.waitForSelector('#report-what')
  let read: ReportRead = { listeners: [], text: '' }
  expect(await waitFor(async () => {
    const text = await page.locator('#report-preview').textContent() ?? ''
    let parsed: { diagnostics?: { browser?: { tlsListeners?: ReportedListener[] } } | null }
    try { parsed = JSON.parse(text === '' ? '{}' : text) as typeof parsed } catch { return false }
    if (parsed.diagnostics === undefined || parsed.diagnostics === null) return false
    read = { listeners: parsed.diagnostics.browser?.tlsListeners ?? [], text }
    return true
  }), 'the report preview was never built').toBe(true)
  await runCommand('tab.close')
  expect(await waitFor(() => reportPageOpen() === undefined), 'the report tab did not close').toBe(true)
  return read
}

/** The report as a new page shows it, looked at again until `ok` holds: a failed handshake is counted a moment after its client sees the connection end. */
async function reportWhere (ok: (read: ReportRead) => boolean): Promise<ReportRead> {
  let last: ReportRead = { listeners: [], text: '' }
  expect(await waitFor(async () => { last = await lookAtReport(); return ok(last) }, CLIENT_TIMEOUT_MS), JSON.stringify(last.listeners)).toBe(true)
  return last
}

/** A line from the middle of a PEM body: a leak of any slice of the secret shows as this, without matching on the armour alone. */
const bodyLine = (pem: string): string => pem.split('\n').filter((line) => line !== '' && !line.startsWith('-----'))[1] ?? ''

it('[app:tls-listener-serves-plaintext-to-the-app] a TLS client reaches the page\'s listener, which reads its bytes and answers in plaintext, and sees the SNI name, the protocol both offered and that no client certificate was asked for', async () => {
  await withListener({ cert: server.leafCert, key: server.leafKey, alpnProtocols: ['http/1.1', 'h2'] }, async ({ id, port }) => {
    expect(port, 'a port inside the granted range').toBeGreaterThanOrEqual(RANGE_LOW)
    expect(port).toBeLessThanOrEqual(RANGE_HIGH)

    const client = await dial(port, { ALPNProtocols: ['h2'] })
    expect(client, 'the client got the app\'s answer over a verified session').toMatchObject({
      secure: true, authorized: true, serverCommonName: 'localhost', alpnProtocol: 'h2', text: 'answer: hello over tls'
    })
    const [first] = await seenAtLeast(id, 1)
    expect(first, 'the page was told what the handshake established').toEqual({
      authorized: false, alpnProtocol: 'h2', servername: 'localhost', peerCommonName: null, received: 'hello over tls'
    })
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-serves-plaintext-to-the-app] a listener given a PKCS#12 bundle and its passphrase serves it, the bytes of the bundle having crossed from the page', async () => {
  await withListener({ pfx: Array.from(clients.pfx), passphrase: clients.passphrase }, async ({ id, port }) => {
    // The bundle holds the client fixture's certificate, which names no host: this checks which certificate was served.
    const client = await dial(port, { rejectUnauthorized: false, ca: undefined }, 'from a pfx listener')
    expect(client).toMatchObject({ secure: true, authorized: false, serverCommonName: clients.commonName, text: 'answer: from a pfx listener' })
    const [first] = await seenAtLeast(id, 1)
    expect(first).toMatchObject({ received: 'from a pfx listener', servername: 'localhost' })
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-reports-the-client-certificate] a listener that asks for a client certificate reports one from its ca as authorized with its subject, and refuses a client with none, or one from another ca, before the page hears of it', async () => {
  await withListener({ cert: server.leafCert, key: server.leafKey, requestCert: true, ca: clients.caCert }, async ({ id, port }) => {
    const proper = await dial(port, { cert: clients.cert, key: clients.key }, 'with a certificate')
    expect(proper).toMatchObject({ secure: true, text: 'answer: with a certificate' })
    expect((await seenAtLeast(id, 1))[0]).toMatchObject({ authorized: true, peerCommonName: clients.commonName, received: 'with a certificate' })

    // Under TLS 1.3 a client finishes its side of the handshake before the server has judged its certificate, so what
    // the client reports (an alert, or only a closed connection) is the runtime's; what matters is the answer it never got.
    const none = await dial(port, {}, 'without a certificate')
    expect(none.text, 'no answer reached a client with no certificate').toBe('')
    expect(none.error, 'and the connection was closed, not left waiting').not.toBe('TEST_TIMEOUT')

    const foreign = await dial(port, { cert: server.leafCert, key: server.leafKey }, 'from another ca')
    expect(foreign.text, 'no answer reached a client whose certificate the ca does not vouch for').toBe('')
    expect(foreign.error).not.toBe('TEST_TIMEOUT')

    // The next good connection is the page's next read: nothing arrived between.
    await dial(port, { cert: clients.cert, key: clients.key }, 'after the refusals')
    const all = await seenAtLeast(id, 2)
    await delay(ABSENCE_SETTLE_MS)
    const settled = await call('seen', id)
    expect(settled.map((entry) => entry.received), 'only the two good connections reached the page, in order').toEqual(['with a certificate', 'after the refusals'])
    expect(all).toHaveLength(2)

    const report = await reportWhere(({ listeners }) => listeners.some((l) => l.port === port && l.handshakesFailed === 2))
    expect(report.listeners.find((l) => l.port === port)?.lastErrorCode, 'the two refusals are counted, by code').toMatch(/^[A-Z0-9_]+$/)
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-reports-the-client-certificate] with rejectUnauthorized false a client whose certificate fails verification, or who sent none, reaches the page as unauthorized, with the reason', async () => {
  await withListener({ cert: server.leafCert, key: server.leafKey, requestCert: true, rejectUnauthorized: false, ca: clients.caCert }, async ({ id, port }) => {
    const foreign = await dial(port, { cert: server.leafCert, key: server.leafKey }, 'from another ca')
    expect(foreign).toMatchObject({ secure: true, text: 'answer: from another ca' })
    const none = await dial(port, {}, 'without a certificate')
    expect(none).toMatchObject({ secure: true, text: 'answer: without a certificate' })

    const [wrongCa, noCertificate] = await seenAtLeast(id, 2)
    expect(wrongCa, 'a certificate from another ca').toMatchObject({ authorized: false, peerCommonName: 'localhost', received: 'from another ca' })
    expect(wrongCa?.authorizationError, 'with the runtime\'s own code for why').toMatch(/^[A-Z0-9_]+$/)
    expect(noCertificate, 'no certificate at all').toMatchObject({ authorized: false, peerCommonName: null, received: 'without a certificate' })
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-reports-the-client-certificate] a listener issues no session ticket, and a client that presents one anyway is given a full handshake, so one that sent no certificate, or one the ca does not vouch for, is never reported as authorized', async () => {
  await withListener({ cert: server.leafCert, key: server.leafKey, requestCert: true, rejectUnauthorized: false, ca: clients.caCert }, async ({ id, port }) => {
    const earlierNone = await dial(port, {}, 'first, without a certificate')
    const laterNone = await dial(port, { ...(earlierNone.session === undefined ? {} : { session: earlierNone.session }) }, 'again, without a certificate')
    const earlierForeign = await dial(port, { cert: server.leafCert, key: server.leafKey }, 'first, from another ca')
    const laterForeign = await dial(port, { cert: server.leafCert, key: server.leafKey, ...(earlierForeign.session === undefined ? {} : { session: earlierForeign.session }) }, 'again, from another ca')

    // The runtime's TLS here hands out none once tickets are off, so there is nothing for the second dial to present; a
    // listener that issued one again would show here, and in the dials' answers below.
    expect(earlierNone.session, 'the first connection was given no ticket').toBeUndefined()
    expect(earlierForeign.session, 'the first connection was given no ticket').toBeUndefined()
    for (const [what, resumed] of [['no certificate', laterNone], ['a certificate from another ca', laterForeign]] as const) {
      expect(resumed, `${what}: answered`).toMatchObject({ secure: true })
      expect(resumed.reused, `${what}: the client's ticket was not honoured`).toBe(false)
    }
    const all = await seenAtLeast(id, 4)
    expect(all.map((entry) => entry.authorized), 'no connection is authorized: none presented a certificate the ca vouches for').toEqual([false, false, false, false])
    expect(all.map((entry) => entry.received)).toEqual(['first, without a certificate', 'again, without a certificate', 'first, from another ca', 'again, from another ca'])
    for (const entry of all) expect(entry.authorizationError, 'each carries the runtime\'s code for why').toMatch(/^[A-Z0-9_]+$/)
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-serves-plaintext-to-the-app] a listener given an encrypted key and its passphrase serves its certificate', async () => {
  await withListener({ cert: clients.cert, key: clients.encryptedKey, passphrase: clients.passphrase }, async ({ id, port }) => {
    const client = await dial(port, { rejectUnauthorized: false, ca: undefined }, 'from an encrypted key')
    expect(client).toMatchObject({ secure: true, serverCommonName: clients.commonName, text: 'answer: from an encrypted key' })
    expect((await seenAtLeast(id, 1))[0]).toMatchObject({ received: 'from an encrypted key' })
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-never-delivers-a-failed-handshake] a client that sends garbage, plain HTTP or an ALPN offer the listener cannot meet is reset and never reaches the page, the next read is the next good connection, and the report counts the failures by the runtime\'s code', async () => {
  await withListener({ cert: server.leafCert, key: server.leafKey, alpnProtocols: ['h2'] }, async ({ id, port }) => {
    await dialPlain(port, 'not a TLS record at all\r\n')
    await dialPlain(port, 'GET / HTTP/1.1\r\nHost: localhost\r\n\r\n')
    const mismatch = await dial(port, { ALPNProtocols: ['spdy/3'] }, 'wrong protocol')
    expect(mismatch.text, 'the client whose offer shared nothing with the listener\'s was answered nothing').toBe('')

    await delay(ABSENCE_SETTLE_MS)
    expect(await call('seen', id), 'three failed handshakes, and the page was told of none').toEqual([])

    const good = await dial(port, { ALPNProtocols: ['h2'] }, 'the first good one')
    expect(good).toMatchObject({ secure: true, text: 'answer: the first good one' })
    const arrived = await seenAtLeast(id, 1)
    expect(arrived.map((entry) => entry.received), 'the first connection the page read is the good one').toEqual(['the first good one'])

    const report = await reportWhere(({ listeners }) => listeners.some((l) => l.port === port && l.handshakesFailed === 3))
    expect(report.listeners.find((l) => l.port === port), 'counted, with the code of the latest failure and never its text').toMatchObject({
      scope: 'local', handshakesFailed: 3, lastErrorCode: 'ERR_SSL_NO_APPLICATION_PROTOCOL'
    })
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-never-delivers-a-failed-handshake] connections that say nothing fill one address\'s places and no more: the ninth from it is reset and counted, and its places free when they go', async () => {
  await withListener({ cert: server.leafCert, key: server.leafKey }, async ({ id, port }) => {
    const silent = Array.from({ length: 9 }, () => {
      const socket = netConnect({ host: '127.0.0.1', port })
      socket.on('error', () => {})
      socket.resume()
      return socket
    })
    try {
      // Eight are held for the handshake deadline: the one that is reset is the ninth, and the report counts it by its own code.
      const report = await reportWhere(({ listeners }) => listeners.some((l) => l.port === port && l.lastErrorCode === 'ERR_TLS_TOO_MANY_PENDING'))
      expect(report.listeners.find((l) => l.port === port)?.handshakesFailed).toBeGreaterThanOrEqual(1)
      // The reset reaches the client a moment after the report shows it.
      expect(await waitFor(async () => silent.filter((socket) => socket.destroyed).length === 1, CLIENT_TIMEOUT_MS), 'exactly one was reset').toBe(true)
    } finally {
      for (const socket of silent) socket.destroy()
    }
    expect(await waitFor(async () => (await dial(port, {}, 'after the silent ones')).text === 'answer: after the silent ones', CLIENT_TIMEOUT_MS), 'a good connection is served once the places are free').toBe(true)
    expect((await seenAtLeast(id, 1)).map((entry) => entry.received)).toContain('after the silent ones')
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-appears-in-the-report-without-its-key] orivon://report lists each listener with its port, scope, certificate subject and expiry, reads a bundle\'s certificate only once a handshake has, and never holds a key, a passphrase or a PEM; a closed listener is gone', async () => {
  await withListener({ cert: server.leafCert, key: server.leafKey }, async (pem) => {
    await withListener({ pfx: Array.from(clients.pfx), passphrase: clients.passphrase }, async (bundle) => {
      const before = await reportWhere(({ listeners }) => [pem.port, bundle.port].every((port) => listeners.some((l) => l.port === port)))
      expect(before.listeners.find((l) => l.port === pem.port)).toMatchObject({
        scope: 'local', subject: 'CN=localhost', handshakesFailed: 0, lastErrorCode: 'none'
      })
      expect(before.listeners.find((l) => l.port === pem.port)?.validTo, 'the expiry as Node prints it').toMatch(/ GMT$/)
      expect(before.listeners.find((l) => l.port === bundle.port), 'a bundle\'s certificate is read from its first handshake').toMatchObject({ subject: 'not read yet', validTo: 'not read yet' })

      expect(await dial(bundle.port, { rejectUnauthorized: false, ca: undefined })).toMatchObject({ secure: true })
      const after = await reportWhere(({ listeners }) => listeners.some((l) => l.port === bundle.port && l.subject !== 'not read yet'))
      expect(after.listeners.find((l) => l.port === bundle.port)?.subject).toBe(`CN=${clients.commonName}`)

      for (const secret of [bodyLine(server.leafKey), bodyLine(clients.key), bodyLine(clients.cert), clients.passphrase, Buffer.from(clients.pfx).toString('base64').slice(0, 40)]) {
        expect(after.text, 'the report never holds what the app handed the listener').not.toContain(secret)
      }
      expect(after.text).not.toMatch(/PRIVATE KEY|-----BEGIN/)
    })
    await call('close', pem.id)
    const closed = await reportWhere(({ listeners }) => listeners.every((l) => l.port !== pem.port))
    expect(closed.listeners.some((l) => l.port === pem.port), 'a closed listener is no longer reported').toBe(false)
  })
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-refuses-unusable-credentials] credentials the runtime cannot load reject the call as invalid before a port opens, the error names the option and never holds the key, the passphrase or the value given', async () => {
  const other = generateSelfSignedFixture()
  const marker = 'MARKER-5d0a7c1e'
  const refusals: ReadonlyArray<{ readonly what: string, readonly options: ListenOptions, readonly message?: string }> = [
    { what: 'a key that does not match its certificate', options: { cert: server.leafCert, key: other.key } },
    { what: 'a certificate with no key', options: { cert: server.leafCert } },
    { what: 'no certificate at all', options: {} },
    { what: 'a certificate that is not PEM', options: { cert: `${marker} is not a certificate`, key: server.leafKey } },
    { what: 'an encrypted key with no passphrase', options: { cert: clients.cert, key: clients.encryptedKey } },
    { what: 'an encrypted key under the wrong passphrase', options: { cert: clients.cert, key: clients.encryptedKey, passphrase: `${marker}-wrong` } },
    { what: 'a bundle under the wrong passphrase', options: { pfx: Array.from(clients.pfx), passphrase: `${marker}-wrong` } },
    { what: 'an option the call does not know', options: { cert: server.leafCert, key: server.leafKey, bogusOption: marker } },
    { what: 'a certificate that is empty', options: { cert: '', key: server.leafKey } },
    { what: 'a bundle that is empty', options: { pfx: [] } },
    // Last: the broker stops waiting for this one after its deadline, but its derivation runs on to the end on a thread of its own.
    { what: 'a bundle whose key derivation takes longer than the broker allows', options: { pfx: Array.from(costly.pfx), passphrase: costly.passphrase }, message: 'pfx is too costly to decrypt' }
  ]
  const never = [bodyLine(server.leafKey), bodyLine(other.key), bodyLine(clients.encryptedKey), marker, 'PRIVATE KEY', costly.passphrase]
  for (const { what, options, message: expected } of refusals) {
    const result = await call('listen', { port: 0, ...options })
    expect(result, what).toMatchObject({ ok: false, code: 'invalid', ...(expected === undefined ? {} : { message: expected }) })
    const message = result.ok ? '' : result.message
    for (const text of never) expect(message, `${what}: the message holds none of what was given`).not.toContain(text)
  }
  const none = await reportWhere(() => true)
  expect(none.listeners, 'no refusal left a listener behind').toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:tls-listener-needs-the-listen-grant] listenSecure is refused as denied for a port outside the granted range and for the network scope under a local grant, and opens nothing', async () => {
  for (const options of [{ port: 47700 }, { port: 0, scope: 'network' }, { port: 47650, scope: 'network' }]) {
    const result = await call('listen', { cert: server.leafCert, key: server.leafKey, ...options })
    expect(result, JSON.stringify(options)).toMatchObject({ ok: false, code: 'denied' })
  }
  const none = await reportWhere(() => true)
  expect(none.listeners, 'a denied call opens no listener').toEqual([])
}, QA_TEST_TIMEOUT_MS)
