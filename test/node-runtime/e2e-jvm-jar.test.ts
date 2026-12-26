// A site that ships a program built as Java is and a .jar, and starts it in its tab: the program serves HTTP, dials another
// server by TCP and UDP, starts a second program and writes files, under the site's own grants. The page starts it from the files
// a built Java consists of (`jdk.json`, the program, the files it reads), so one set of cases runs against two of them:
//
// - a stand-in, always: jvm-jar/stand-in.c, which does what the program in the jar does and prints the same lines;
// - Java itself, where ORIVON_JVM_DIST names the folder of a built one and ORIVON_JVM_JAR the jar (tests/jars/tab of
//   orivon-jvm-wasm). ORIVON_JVM_OPTIONS adds options of Java, split at spaces. Without them these cases are skipped, and say so.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-jvm-jar.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { createHash } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { readFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, findChrome, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { activeId, newTab, openSite } from '../app-behaviours/tab-tunnel-support.js'
import type { CapabilityKind, Manifest } from '../../src/contracts/index.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { JavaState, JvmJarApi } from './jvm-jar/page-entry.js'

const TITLE = 'a site with a jar'
const DIST = '/orivon-plugins/orivon-jvm-wasm/'
const FOLDER = process.env['ORIVON_JVM_DIST']
const JAR = process.env['ORIVON_JVM_JAR']
const OPTIONS = (process.env['ORIVON_JVM_OPTIONS'] ?? '').split(' ').filter((option) => option !== '')
const HAS_JAVA = FOLDER !== undefined && JAR !== undefined
/** A start of Java compiles a program of 40 MB the first time a page asks for it. */
const JAVA_TIMEOUT = 300_000

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** What a site serves of one Java, by path from its root, and the hash of its jar. */
interface Program { readonly files: Record<string, Uint8Array>, readonly jar: { readonly url: string, readonly sha256: string }, readonly options: readonly string[], readonly ms: number }

function standIn (): Program {
  const { java } = JSON.parse(readFileSync(new URL('./jvm-jar/stand-in.generated.json', import.meta.url), 'utf8')) as { java: string }
  const program = new Uint8Array(inflateRawSync(Buffer.from(java, 'base64')))
  const release = new TextEncoder().encode('JAVA_VERSION="stand-in"\n')
  const jar = new TextEncoder().encode('the stand-in reads no jar, and is given one all the same\n')
  const jdk = {
    version: 'stand-in',
    home: '/usr/lib/jvm/orivon',
    program: { url: 'java.wasm', sha256: sha256(program) },
    files: [{ path: '/usr/lib/jvm/orivon/release', url: 'jdk/release', sha256: sha256(release) }]
  }
  return {
    files: { [`${DIST}jdk.json`]: new TextEncoder().encode(JSON.stringify(jdk)), [`${DIST}java.wasm`]: program, [`${DIST}jdk/release`]: release, '/app.jar': jar },
    jar: { url: '/app.jar', sha256: sha256(jar) },
    options: [],
    ms: 30_000
  }
}

function realJava (folder: string, path: string): Program {
  const jdk = JSON.parse(readFileSync(join(folder, 'jdk.json'), 'utf8')) as { program: { url: string }, files: Array<{ url: string }> }
  const files: Record<string, Uint8Array> = { [`${DIST}jdk.json`]: readFileSync(join(folder, 'jdk.json')) }
  for (const { url } of [jdk.program, ...jdk.files]) files[`${DIST}${url}`] = readFileSync(join(folder, url))
  const jar = readFileSync(path)
  return { files: { ...files, '/app.jar': jar }, jar: { url: '/app.jar', sha256: sha256(jar) }, options: OPTIONS, ms: JAVA_TIMEOUT }
}

/** The server a program dials, by TCP and by UDP, and what reached it. */
async function startServer (): Promise<{ tcp: number, udp: number, seen: { connections: number, tcp: string[], udp: string[] }, close: () => void }> {
  const seen = { connections: 0, tcp: [] as string[], udp: [] as string[] }
  const tcp = createServer((socket) => {
    seen.connections++
    socket.on('error', () => {})
    socket.once('data', (data) => { seen.tcp.push(String(data)); socket.end('pong by TCP\n') })
  })
  const udp = createSocket('udp4')
  udp.on('message', (data, from) => { seen.udp.push(String(data)); udp.send('pong by UDP', from.port, from.address) })
  await new Promise<void>((resolve) => { tcp.listen(0, '127.0.0.1', resolve) })
  await new Promise<void>((resolve) => { udp.bind(0, '127.0.0.1', resolve) })
  return { tcp: (tcp.address() as AddressInfo).port, udp: udp.address().port, seen, close: () => { tcp.close(); udp.close() } }
}

const freePort = async (): Promise<number> => await new Promise((resolve) => {
  const probe = createServer()
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address() as AddressInfo; probe.close(() => { resolve(port) }) })
})

const outsideReaches = async (port: number): Promise<string> => await new Promise((resolve) => {
  const socket = connect(port, '127.0.0.1', () => { resolve('reached'); socket.destroy() })
  socket.on('error', (error: NodeJS.ErrnoException) => { resolve(error.code ?? 'error') })
})

async function call<K extends keyof JvmJarApi> (view: Page, name: K, ...args: Parameters<JvmJarApi[K]>): Promise<Awaited<ReturnType<JvmJarApi[K]>>> {
  return await view.evaluate(async ({ name, args }: { name: string, args: unknown[] }) => await (globalThis as unknown as { jvmJar: Record<string, (...a: unknown[]) => unknown> }).jvmJar[name]?.(...args), { name, args }) as Awaited<ReturnType<JvmJarApi[K]>>
}

/** One launch of the browser with two sites that ship the same program: `granted` holds what it needs, `plain` asked for nothing but its files. */
class Sites {
  app!: ElectronApplication
  server!: Awaited<ReturnType<typeof startServer>>
  ports: number[] = []
  #runs = 0

  constructor (readonly name: string, readonly program: Program) {}

  origin (site: 'granted' | 'plain'): string { return `https://jar-${site}-${this.name}.orivon.test` }

  async start (): Promise<void> {
    this.server = await startServer()
    this.ports = [await freePort(), await freePort()]
    this.app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
    const listen = this.ports.map(String)
    const dial = [this.server.tcp, ...this.ports].map((port) => `127.0.0.1:${port}`)
    const send = [`127.0.0.1:${this.server.udp}`]
    const embed = this.ports.map((port) => `http://*.localhost:${port}`)
    await this.#serve('granted', { fs: {}, net: { tcp: { connect: dial, listen: { local: listen } }, udp: { send, bind: { local: ['1024-65535'] } } }, web: { embed: { origins: embed } } }, [
      { capability: 'tcp.connect', patterns: dial }, { capability: 'tcp.listen.local', patterns: listen },
      { capability: 'udp.send', patterns: send }, { capability: 'udp.bind.local', patterns: ['1024-65535'] }, { capability: 'web.embed', patterns: embed }
    ])
    await this.#serve('plain', { fs: {} }, [])
  }

  async #serve (site: 'granted' | 'plain', capabilities: Manifest['capabilities'], grants: ReadonlyArray<{ capability: CapabilityKind, patterns: readonly string[] }>): Promise<void> {
    const files: Record<string, Uint8Array> = {
      '/index.html': new TextEncoder().encode(`<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body></body></html>`),
      '/app.js': await bundleForApp(fileURLToPath(new URL('./jvm-jar/page-entry.ts', import.meta.url))),
      ...this.program.files
    }
    const manifest: Manifest = {
      orivonApiVersion: 0, id: `app.orivon.jar-${site}-e2e`, name: `${TITLE}, ${site}`, version: '1.0.0', entry: 'index.html',
      assets: Object.keys(files).map((path) => path.slice(1)).filter((path) => path !== 'index.html'), crossOriginIsolated: true, capabilities
    }
    expect(await serveApp(this.app, this.origin(site), manifest, 'fs', files, [], grants)).toEqual({ granted: true, registered: true })
  }

  async close (): Promise<void> {
    this.server.close()
    await closeElectronApp(this.app)
    expect(await assertNoElectronSurvivors()).toEqual([])
  }

  /** The site in the tab in front, loaded anew. */
  async open (site: 'granted' | 'plain' = 'granted'): Promise<Page> {
    const view = await navigateToFixture(this.app, `${this.origin(site)}/`, TITLE) as unknown as Page
    await waitForPageGlobal(view as never, 'jvmJar')
    return view
  }

  /** The site in a tab of its own, beside those that show it already. */
  async openBeside (others: readonly Page[]): Promise<{ id: string, view: Page }> {
    const chrome = findChrome(this.app) as Page
    const id = await newTab(chrome)
    return { id, view: await openSite(this.app, chrome, `${this.origin('granted')}/`, TITLE, 'jvmJar', others) }
  }

  async run (view: Page, ...args: string[]): Promise<string> {
    const name = `run ${String(++this.#runs)}`
    await call(view, 'start', name, this.program.jar, args, this.program.options)
    return name
  }

  async until (view: Page, name: string, done: (state: JavaState) => boolean): Promise<JavaState> {
    let state = await call(view, 'state', name)
    await waitFor(async () => { state = await call(view, 'state', name); return done(state) || state.ended || state.error !== undefined }, this.program.ms)
    if (!done(state)) throw new Error(`the program did not get there: ${JSON.stringify(state)}`)
    return state
  }

  /** What a program printed and how it ended, once it has. */
  async ended (view: Page, name: string): Promise<{ out: string[], err: string, code: number | null }> {
    const { out, err, code } = await this.until(view, name, (state) => state.ended)
    return { out: out.split('\n').filter((line) => line !== ''), err, code }
  }

  /** Starts a server and waits for it to take connections. */
  async serving (view: Page, port: number): Promise<string> {
    const name = await this.run(view, 'serve', String(port))
    await this.until(view, name, ({ out }) => out.includes(`listening on ${port}\n`))
    return name
  }

  async stop (view: Page, name: string, port: number): Promise<void> {
    expect((await call(view, 'request', port, 'GET', '/stop')).text).toBe('stopping')
    expect(await this.ended(view, name)).toEqual({ out: [`listening on ${port}`, 'stopped'], err: '', code: 0 })
  }
}

// ---- The cases, each said once for both programs

const PAGE = { title: 'page of the program', heading: 'served by the program' }

async function servesThePage (sites: Sites): Promise<void> {
  const view = await sites.open()
  const port = sites.ports[0] as number
  const name = await sites.serving(view, port)
  const page = await call(view, 'request', port, 'GET', '/')
  expect({ status: page.status, type: page.type }).toEqual({ status: 200, type: 'text/html; charset=utf-8' })
  expect(page.text).toContain('<h1>served by the program</h1>')
  expect((await call(view, 'request', port, 'POST', '/echo?of=this', 'a body')).text).toBe('POST /echo?of=this a body')
  expect(await call(view, 'show', `http://program.localhost:${port}/`)).toEqual(PAGE)
  await sites.stop(view, name, port)
  expect(await outsideReaches(port)).toBe('ECONNREFUSED')
}

async function dialsAServer (sites: Sites): Promise<void> {
  const view = await sites.open()
  const { seen, tcp, udp } = sites.server
  const before = { connections: seen.connections, tcp: seen.tcp.length, udp: seen.udp.length }
  expect(await sites.ended(view, await sites.run(view, 'dial', String(tcp), String(udp)))).toEqual({ out: ['TCP answered: pong by TCP', 'UDP answered: pong by UDP'], err: '', code: 0 })
  expect({ connections: seen.connections - before.connections, tcp: seen.tcp.slice(before.tcp), udp: seen.udp.slice(before.udp) }).toEqual({ connections: 1, tcp: ['ping by TCP\n'], udp: ['ping by UDP'] })
}

async function startsAnother (sites: Sites): Promise<void> {
  const view = await sites.open()
  expect(await sites.ended(view, await sites.run(view, 'child'))).toEqual({ out: ['said by the second program: hello', 'the second program ended with 5'], err: '', code: 0 })
}

async function keepsItsFiles (sites: Sites): Promise<void> {
  const first = await sites.open()
  const chrome = findChrome(sites.app) as Page
  const text = `kept ${String(Date.now())}`
  // Another tab first: the browser ends with its last one.
  const writing = await sites.openBeside([first])
  expect(await sites.ended(writing.view, await sites.run(writing.view, 'write', '/kept.txt', text))).toEqual({ out: [`wrote ${text.length} bytes`], err: '', code: 0 })
  await chrome.click(`[data-id="${writing.id}"] .close`)
  expect(await waitFor(async () => !(await tabIds(chrome)).includes(writing.id) && writing.view.isClosed())).toBe(true)
  const reading = await sites.openBeside([first])
  expect(await sites.ended(reading.view, await sites.run(reading.view, 'read', '/kept.txt'))).toEqual({ out: [`read ${text}`], err: '', code: 0 })
  await chrome.click(`[data-id="${reading.id}"] .close`)
  expect(await waitFor(async () => !(await tabIds(chrome)).includes(reading.id))).toBe(true)
}

async function isRefused (sites: Sites): Promise<void> {
  const view = await sites.open('plain')
  const { seen, tcp, udp } = sites.server
  const before = JSON.stringify(seen)
  const { out, code } = await sites.ended(view, await sites.run(view, 'dial', String(tcp), String(udp)))
  expect(out).toEqual(['TCP refused: Permission denied', 'UDP refused: Permission denied'])
  expect(code).toBe(1)
  expect(JSON.stringify(seen)).toBe(before)
  // Its own files it has, as any site that asked for them.
  expect((await sites.ended(view, await sites.run(view, 'write', '/kept.txt', 'mine'))).out).toEqual(['wrote 4 bytes'])
}

async function runsInTwoTabs (sites: Sites): Promise<void> {
  const [one, other] = sites.ports as [number, number]
  const first = await sites.open()
  const second = await sites.openBeside([first])
  const running = await sites.serving(first, one)
  const beside = await sites.serving(second.view, other)
  // Each tab reaches the program of the other: they are servers of one computer.
  expect((await call(first, 'request', other, 'GET', '/echo')).text).toBe('GET /echo ')
  expect((await call(second.view, 'request', one, 'GET', '/echo')).text).toBe('GET /echo ')
  const taken = await sites.ended(second.view, await sites.run(second.view, 'serve', String(one)))
  // glibc's words, or those of the library these programs are built with.
  expect(taken.out).toEqual([expect.stringMatching(/^serve refused: Address (already )?in use$/)])
  expect(taken.code).toBe(1)
  // The first tab's program runs on when the second tab goes, and the second's goes with its tab.
  const chrome = findChrome(sites.app) as Page
  expect(await activeId(chrome)).toBe(second.id)
  await chrome.click(`[data-id="${second.id}"] .close`)
  expect(await waitFor(async () => await outsideReaches(other) === 'ECONNREFUSED', 20_000), `${beside} ended with its tab`).toBe(true)
  expect((await call(first, 'request', one, 'GET', '/echo')).text).toBe('GET /echo ')
  await sites.stop(first, running, one)
}

async function doesItAll (sites: Sites): Promise<void> {
  const view = await sites.open()
  const [port] = sites.ports as [number]
  const name = await sites.run(view, 'all', String(port), String(sites.server.tcp), String(sites.server.udp), '/beside.txt')
  await sites.until(view, name, ({ out }) => out.includes(`listening on ${port}\n`))
  expect(await call(view, 'show', `http://program.localhost:${port}/`)).toEqual(PAGE)
  expect((await call(view, 'request', port, 'GET', '/stop')).text).toBe('stopping')
  expect(await sites.ended(view, name)).toEqual({
    out: ['wrote 23 bytes', 'TCP answered: pong by TCP', 'UDP answered: pong by UDP', 'said by the second program: hello', 'the second program ended with 5', `listening on ${port}`, 'stopped'],
    err: '',
    code: 0
  })
  expect((await sites.ended(view, await sites.run(view, 'read', '/beside.txt'))).out).toEqual(['read written beside a server'])
}

describe('a program built as Java is, in the tab of a site that ships it', () => {
  const sites = new Sites('stand-in', standIn())
  beforeAll(async () => { await sites.start() }, 120_000)
  afterAll(async () => { await sites.close() }, 60_000)

  it('[app:wasix-page-shows-its-program-server] serves HTTP on loopback, which the page asks and shows in a frame', async () => { await servesThePage(sites) }, 90_000)
  it('[app:wasix-dials-tcp-and-udp] dials a server by TCP, and sends it a datagram and gets one back', async () => { await dialsAServer(sites) }, 60_000)
  it('[app:wasix-in-page-starts-itself] starts a second program from the files the page gave it', async () => { await startsAnother(sites) }, 60_000)
  it('[app:wasix-files-outlive-the-tab] writes a file that is there when its tab was closed and another opened', async () => { await keepsItsFiles(sites) }, 90_000)
  it('[app:wasix-datagrams-refused-without-grant] is refused by TCP and by UDP on a site that asked for no network, and nothing reaches the server', async () => { await isRefused(sites) }, 60_000)
  it('[app:wasix-one-program-in-each-tab] runs in two tabs of one site at once, which share its ports and end apart', async () => { await runsInTwoTabs(sites) }, 90_000)
  it('does all of it in one run', async () => { await doesItAll(sites) }, 60_000)
})

if (!HAS_JAVA) console.warn('\n*** e2e-jvm-jar: JAVA ITSELF IS NOT TESTED. Name a built one in ORIVON_JVM_DIST and the jar in ORIVON_JVM_JAR. ***\n')

describe.skipIf(!HAS_JAVA)(`Java itself, in the tab of a site that ships a jar${HAS_JAVA ? '' : ' (SKIPPED: ORIVON_JVM_DIST and ORIVON_JVM_JAR are not set)'}`, () => {
  let sites: Sites
  beforeAll(async () => {
    sites = new Sites('java', realJava(FOLDER as string, JAR as string))
    await sites.start()
  }, JAVA_TIMEOUT)
  afterAll(async () => { await sites.close() }, 60_000)

  it('serves HTTP on loopback, which the page asks and shows in a frame', async () => { await servesThePage(sites) }, JAVA_TIMEOUT)
  it('dials a server by TCP, and sends it a datagram and gets one back', async () => { await dialsAServer(sites) }, JAVA_TIMEOUT)
  it('starts a second Java', async () => { await startsAnother(sites) }, JAVA_TIMEOUT)
  it('writes a file that is there when its tab was closed and another opened', async () => { await keepsItsFiles(sites) }, JAVA_TIMEOUT)
  it('is refused by TCP and by UDP on a site that asked for no network, and nothing reaches the server', async () => { await isRefused(sites) }, JAVA_TIMEOUT)
  it('runs in two tabs of one site at once', async () => { await runsInTwoTabs(sites) }, JAVA_TIMEOUT)
  it('does all of it in one run', async () => { await doesItAll(sites) }, JAVA_TIMEOUT)
})
