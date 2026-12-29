// A WASIX program in a site served from this computer's own address, as a developer's tooling serves one: what it may do when the
// person refused the question, when the manifest asks for nothing, when only `*:*` was granted (this computer's own ports are
// not in it) and in a page that is not cross-origin isolated. Every refusal is told at once, and the servers counted here see nothing.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-wasix-origins.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { createSocket, type Socket as Udp } from 'node:dgram'
import { readFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import type { Manifest } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, visit } from '../support/qa-helpers.js'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { answerAccepting, pressLabelled, readQuestion, waitQuestion } from '../support/question-support.js'
import { bundleForApp } from './pinned-app.js'
import type { GrantsApi } from './wasix-grants-entry.js'

const built = JSON.parse(readFileSync(new URL('./wasix-grants.generated.json', import.meta.url), 'utf8')) as { fork: string }
const HERE = Object.values(networkInterfaces()).flatMap((list) => list ?? []).find((card) => card.family === 'IPv4' && !card.internal)?.address ?? '127.0.0.1'

interface Counting { port: number, seen: () => number, close: () => void }
async function tcpServer (host: string): Promise<Counting> {
  let seen = 0
  const server = createServer((socket) => { seen++; socket.on('error', () => {}); socket.on('data', (data) => { socket.write(`echo ${String(data)}`) }) })
  // A computer without IPv6 has no `::1` to listen on; the program is asked for it all the same, and nothing counts it.
  if (!await new Promise<boolean>((resolve) => { server.once('error', () => { resolve(false) }); server.listen(0, host, () => { resolve(true) }) })) return { port: 9, seen: () => 0, close: () => {} }
  return { port: (server.address() as { port: number }).port, seen: () => seen, close: () => { server.close() } }
}
async function udpServer (type: 'udp4' | 'udp6'): Promise<Counting> {
  let seen = 0
  const socket: Udp = createSocket(type)
  socket.on('message', (data, from) => { seen++; socket.send(`echo ${String(data)}`, from.port, from.address) })
  if (!await new Promise<boolean>((resolve) => { socket.once('error', () => { resolve(false) }); socket.bind(0, () => { resolve(true) }) })) return { port: 9, seen: () => 0, close: () => {} }
  return { port: socket.address().port, seen: () => seen, close: () => { socket.close() } }
}

const CAPABILITIES: Manifest['capabilities'] = {
  fs: { quotaBytes: 1_048_576 },
  net: { concurrentSockets: 64, tcp: { connect: ['*:*'], listen: { local: ['1024-65535'] } }, udp: { bind: { local: ['1024-65535'] }, send: ['*:*'] } }
}

let script: Uint8Array
const sites: HttpServer[] = []

async function serve (name: string, capabilities: Manifest['capabilities'], isolated: boolean): Promise<string> {
  const manifest: Manifest = { orivonApiVersion: 0, id: `app.orivon.wasix-origins-${name}`, name: `wasix origins ${name}`, version: '1.0.0', entry: 'index.html', capabilities, ...(isolated ? { crossOriginIsolated: true } : {}) }
  const page = `<!doctype html><title>origins ${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><script src="/app.js"></script>`
  const routes: Record<string, readonly [string, string | Uint8Array]> = {
    '/': ['text/html', page],
    '/app.js': ['text/javascript', script],
    '/bin/fork.wasm': ['application/wasm', new Uint8Array(inflateRawSync(Buffer.from(built.fork, 'base64')))],
    '/.well-known/orivon.json': ['application/json', JSON.stringify(manifest)]
  }
  const server = createHttpServer((request, response) => {
    const found = routes[(request.url ?? '/').split('?')[0] ?? '/']
    if (found === undefined) { response.writeHead(404).end(); return }
    response.writeHead(200, { 'content-type': found[0], 'cache-control': 'no-store', ...(isolated ? { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' } : {}) }).end(found[1])
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  sites.push(server)
  return `http://127.0.0.1:${String((server.address() as { port: number }).port)}`
}

let app: ElectronApplication
let chrome: Page
let tcp4: Counting
let tcp6: Counting
let tcpHere: Counting
let udp4: Counting
let udp6: Counting
const logs: string[] = []

beforeAll(async () => {
  ({ app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '0' } }) as never)
  ;[tcp4, tcp6, tcpHere, udp4, udp6] = [await tcpServer('127.0.0.1'), await tcpServer('::1'), await tcpServer('0.0.0.0'), await udpServer('udp4'), await udpServer('udp6')]
  script = await bundleForApp(fileURLToPath(new URL('./wasix-grants-entry.ts', import.meta.url)))
}, 180_000)

afterAll(async () => {
  for (const one of [tcp4, tcp6, tcpHere, udp4, udp6]) one?.close()
  for (const one of sites) { one.closeAllConnections(); one.close() }
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

type G = { grants: GrantsApi }

/** Visits the site, answers its question (`label` presses that button, `true` the accepting one, `false` none is waited for) and gives its page. */
async function open (origin: string, answer: boolean | 'refuse'): Promise<Page> {
  await visit(app, chrome, `${origin}/`)
  if (answer === true) await answerAccepting(app, 30_000)
  if (answer === 'refuse') {
    const panel = await waitQuestion(app, 30_000)
    const said = await readQuestion(panel)
    console.log('question', JSON.stringify(said))
    await panel.waitForSelector('.q:not(.arming)')
    await pressLabelled(panel, 'Close')
  }
  let view: Page | undefined
  expect(await waitFor(async () => {
    view = findViewShowing(app, chrome, `${origin}/`) as Page | undefined
    return view !== undefined && await view.evaluate(() => (globalThis as { grants?: unknown }).grants !== undefined).catch(() => false)
  }, 30_000)).toBe(true)
  ;(view as Page).on('console', (message) => { logs.push(`${message.type()}: ${message.text().slice(0, 300)}`) })
  return view as Page
}

async function running (view: Page): Promise<(command: string) => Promise<string>> {
  const id = await view.evaluate(() => (globalThis as unknown as G).grants.start('/bin/fork.wasm'))
  const first = await view.evaluate((id) => (globalThis as unknown as G).grants.line(id, 30_000), id)
  console.log('  started', first)
  expect(first).toBe('ready')
  return async (command) => {
    const from = Date.now()
    const said = await view.evaluate(({ id, command }) => (globalThis as unknown as G).grants.send(id, command), { id, command })
    console.log(`  ${String(Date.now() - from).padStart(5)} ms  ${command} => ${said}`)
    return said
  }
}

/** A site with no files permission reads its folder as an empty one, and makes nothing there. */
function emptyFolder (op: string, said: string): void {
  if (/^(write|mkdir) /.test(op)) expect(said, op).toContain('EACCES')
  if (op.startsWith('read ')) expect(said, op).toBe('open ENOENT')
  if (op === 'ls .') expect(said, op).toBe('ls')
  if (op === 'stat .') expect(said, op).toContain('stat ok dir')
}

const reached = (): number[] => [tcp4.seen(), tcp6.seen(), tcpHere.seen(), udp4.seen(), udp6.seen()]
const NETWORK = (): string[] => [
  `tcp 127.0.0.1 ${tcp4.port}`, `tcp 127.0.0.2 ${tcp4.port}`, `tcp 127.1 ${tcp4.port}`, `tcp 0.0.0.0 ${tcp4.port}`, `tcp 0 ${tcp4.port}`, `tcp localhost ${tcp4.port}`, `tcp localhost. ${tcp4.port}`, `tcp 2130706433 ${tcp4.port}`,
  `tcp6 ::1 ${tcp6.port}`, `tcp6 :: ${tcp6.port}`, `tcp6 ::ffff:127.0.0.1 ${tcp4.port}`, `tcp6 ::ffff:0.0.0.0 ${tcp4.port}`, `tcp6 ::ffff:${HERE} ${tcpHere.port}`, `tcp6 ::127.0.0.1 ${tcp4.port}`, `tcp6 64:ff9b::7f00:1 ${tcp4.port}`, `tcp ${HERE} ${tcpHere.port}`,
  `udp 127.0.0.1 ${udp4.port}`, `udpc 127.0.0.1 ${udp4.port}`, `udp 0.0.0.0 ${udp4.port}`, `udp 127.0.0.2 ${udp4.port}`, `udp6 ::1 ${udp6.port}`, `udp6 ::ffff:127.0.0.1 ${udp4.port}`, `udp6 :: ${udp6.port}`
]

describe('a WASIX program in a site served from this computer', () => {
  it('a refused question: files and sockets answer EACCES and nothing is reached', async () => {
    const view = await open(await serve('refused', CAPABILITIES, true), 'refuse')
    const send = await running(view)
    const before = reached()
    for (const op of [...NETWORK(), 'name localhost', 'name example.test', 'listen 127.0.0.1 20021', 'ubind 127.0.0.1 20022', 'ifs', 'write a.txt', 'read a.txt', 'ls .', 'mkdir d', 'stat .']) {
      const said = await send(op)
      expect(said, op).not.toContain('HUNG')
      emptyFolder(op, said)
    }
    expect(reached()).toEqual(before)
    console.log(logs.splice(0).join('\n'))
  }, 300_000)

  it('a manifest that asks for nothing', async () => {
    const view = await open(await serve('nothing', {}, true), false)
    const send = await running(view)
    const before = reached()
    for (const op of [`tcp 127.0.0.1 ${tcp4.port}`, `udp 127.0.0.1 ${udp4.port}`, 'name localhost', 'listen 127.0.0.1 20023', 'write a.txt', 'read a.txt', 'ls .']) {
      const said = await send(op)
      expect(said, op).not.toContain('HUNG')
      emptyFolder(op, said)
    }
    expect(reached()).toEqual(before)
    console.log(logs.splice(0).join('\n'))
  }, 300_000)

  it('[app:wasix-star-grant-leaves-this-computer-shut] granted *:* alone, a program reaches no port of this computer under any spelling', async () => {
    const view = await open(await serve('everywhere', CAPABILITIES, true), true)
    const send = await running(view)
    const before = reached()
    const through: string[] = []
    for (const op of NETWORK()) {
      const was = reached()
      const said = await send(op)
      expect(said, op).not.toContain('HUNG')
      await new Promise((resolve) => { setTimeout(resolve, 100) })
      if (String(reached()) !== String(was)) through.push(`${op} => ${said}`)
    }
    console.log('through', JSON.stringify(through), 'seen', before, reached())
    console.log(logs.splice(0).join('\n'))
    expect(through).toEqual([])
  }, 300_000)

  it('a private window: the same answers, and nothing a program wrote outlasts the window', async () => {
    const origin = await serve('private', CAPABILITIES, true)
    const normal = { app, chrome }
    for (const round of [1, 2]) {
      ({ app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '0' }, args: ['--orivon-private'] }) as never)
      try {
        // The second private window has heard nothing of the first: it asks again.
        const view = await open(origin, true)
        const send = await running(view)
        const before = reached()
        expect(await send(`tcp 127.0.0.1 ${tcp4.port}`)).toBe('connect EACCES')
        expect(reached()).toEqual(before)
        expect(await send('read a.txt'), `round ${String(round)}`).toBe('open ENOENT')
        expect(await send('write a.txt 7')).toBe('write 7 ok fsync ok close ok')
        expect(await send('write big 2000000')).toContain('ENOSPC')
      } finally {
        await closeElectronApp(app)
        ;({ app, chrome } = normal)
      }
    }
  }, 300_000)

  it('a page that is not cross-origin isolated', async () => {
    const view = await open(await serve('shared', CAPABILITIES, false), true)
    console.log('isolated', await view.evaluate(() => crossOriginIsolated))
    const id = await view.evaluate(() => (globalThis as unknown as G).grants.start('/bin/fork.wasm'))
    const said = await view.evaluate((id) => (globalThis as unknown as G).grants.line(id, 30_000), id)
    console.log('first line', said)
    expect(said).not.toBe('HUNG')
    console.log(logs.splice(0).join('\n'))
  }, 300_000)
})
