// What a WebAssembly program asks of the network and of this computer through the members of window.orivon that carry it:
// a multicast group, the port a connection leaves from, a reset, a server on one address, and more programs at once than
// a site gets without asking. The other side is this process, on the same computer.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-wasix-newer-members.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { createSocket } from 'node:dgram'
import { readFileSync, readdirSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, inflateRawSync } from 'node:zlib'
import { reachableCards } from '../../src/broker/policy/local-addresses.js'
import type { CapabilityKind, Manifest } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { NewerMembersApi } from './wasix-newer-members-entry.js'

const SHIM = '../../node_modules/@orivon/shim/src/shim/wasix/'
const PROGRAMS = fileURLToPath(new URL(`${SHIM}programs/`, import.meta.url))
const GROUP = '239.7.7.9'
const PORTS = '1024-65535'
const PROGRAMS_ASKED = 200
/** More than the 64 a site gets without asking, and fewer than the 75 to 80 whose memories one tab holds. */
const AT_ONCE = 70
/** Said in the log where a case has no network card to run on, which no runner of CI lacks. */
const NO_CARD = 'not run: this computer has no network card with an IPv4 address'
const card = reachableCards(networkInterfaces()).flatMap((one) => one.addresses).find((one) => one.family === 'IPv4')?.address

interface Site { readonly origin: string, readonly capabilities: Manifest['capabilities'], readonly grants: ReadonlyArray<{ capability: CapabilityKind, patterns: readonly string[] }> }
const NETWORK = [
  { capability: 'tcp.connect', patterns: ['localhost:*'] }, { capability: 'tcp.listen.local', patterns: [PORTS] }, { capability: 'tcp.listen.network', patterns: [PORTS] },
  { capability: 'udp.bind.local', patterns: [PORTS] }, { capability: 'udp.bind.network', patterns: [PORTS] }
] as const
const net = { tcp: { connect: ['localhost:*'], listen: { local: [PORTS], network: [PORTS] } }, udp: { bind: { local: [PORTS], network: [PORTS] } } }
const ASKS: Site = {
  origin: 'https://wasix-members-asks.orivon.test',
  capabilities: { fs: { quotaBytes: 64 * 1_048_576 }, net: { ...net, udp: { ...net.udp, discovery: true } }, resources: { programs: PROGRAMS_ASKED } },
  grants: [...NETWORK, { capability: 'udp.discovery', patterns: [] }, { capability: 'resources', patterns: [`programs:${PROGRAMS_ASKED}`] }]
}
const PLAIN: Site = { origin: 'https://wasix-members-plain.orivon.test', capabilities: { fs: { quotaBytes: 64 * 1_048_576 }, net }, grants: NETWORK }

let app: ElectronApplication
let view: Page

async function open (site: Site): Promise<void> {
  const files: Record<string, Uint8Array> = {
    '/app.js': await bundleForApp(fileURLToPath(new URL('./wasix-newer-members-entry.ts', import.meta.url))),
    '/index.html': new TextEncoder().encode('<!doctype html><html><head><title>wasix members</title><script src="/app.js"></script></head><body></body></html>')
  }
  for (const name of readdirSync(PROGRAMS)) if (name.endsWith('.gz')) files[`/orivon-programs/${name}`] = readFileSync(join(PROGRAMS, name))
  const fixture = JSON.parse(readFileSync(new URL(`${SHIM}tests/fixtures/linux-net-members.generated.json`, import.meta.url), 'utf8')) as Record<string, string>
  files['/bin/members.wasm'] = new Uint8Array(inflateRawSync(Buffer.from((fixture['exceptions'] ?? fixture['asyncify']) as string, 'base64')))
  // A shell that is a program of the site's own, so that what it starts counts as programs do.
  files['/bin/dash.wasm'] = new Uint8Array(gunzipSync(readFileSync(join(PROGRAMS, 'dash.wasm.gz'))))
  const manifest: Manifest = {
    orivonApiVersion: 0, id: 'app.orivon.wasix-members-e2e', name: 'wasix members e2e fixture', version: '1.0.0', entry: 'index.html',
    assets: Object.keys(files).map((path) => path.slice(1)).filter((path) => path !== 'index.html'), crossOriginIsolated: true, capabilities: site.capabilities
  }
  expect(await serveApp(app, site.origin, manifest, 'fs', files, [], site.grants)).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${site.origin}/`, 'wasix members') as unknown as Page
  await waitForPageGlobal(view as never, 'newerMembers')
}

type Page_ = { newerMembers: NewerMembersApi }
const run = async (program: string, args: string[]): Promise<number> => await view.evaluate(({ program, args }) => (globalThis as unknown as Page_).newerMembers.start(program, args), { program, args })
const start = async (...args: string[]): Promise<number> => await run('/bin/members.wasm', args)
const dash = async (script: string): Promise<string> => await ended(await run('/bin/dash.wasm', ['-c', script]), 150_000)
const printed = async (id: number): Promise<{ text: string, ended: boolean }> => await view.evaluate((of) => (globalThis as unknown as Page_).newerMembers.printed(of), id)

async function until (id: number, done: (state: { text: string, ended: boolean }) => boolean, ms = 20_000): Promise<string> {
  const deadline = Date.now() + ms
  for (;;) {
    const state = await printed(id)
    if (done(state) || state.ended || Date.now() > deadline) return state.text
    await new Promise((resolve) => { setTimeout(resolve, 50) })
  }
}
const ended = async (id: number, ms?: number): Promise<string> => await until(id, () => false, ms)

const free = async (): Promise<number> => await new Promise((resolve) => {
  const server = createServer()
  server.listen(0, () => { const { port } = server.address() as { port: number }; server.close(() => { resolve(port) }) })
})

/** A server that reports the port its one peer comes from and how the connection ended. */
async function peer (): Promise<{ port: number, seen: Promise<{ from: number, end: string }>, close: () => void }> {
  let done!: (value: { from: number, end: string }) => void
  const seen = new Promise<{ from: number, end: string }>((resolve) => { done = resolve })
  const server = createServer((socket) => {
    const from = socket.remotePort as number
    socket.on('data', () => {})
    socket.on('error', (error: NodeJS.ErrnoException) => { done({ from, end: error.code ?? 'error' }) })
    socket.on('end', () => { done({ from, end: 'end' }); socket.end() })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as { port: number }).port, seen, close: () => { server.close() } }
}

const ask = async (host: string, port: number): Promise<string> => await new Promise((resolve) => {
  const socket = connect({ host, port })
  socket.on('data', (data) => { resolve(String(data)); socket.destroy() })
  socket.on('error', (error: NodeJS.ErrnoException) => { resolve(error.code ?? 'error') })
})

/** Starts them, counts those that still run, and ends them. */
const FORKS = `n=0; while [ $n -lt ${AT_ONCE} ]; do sleep 300 & p="$p $!"; n=$((n+1)); done; r=0; for i in $p; do kill -0 $i && r=$((r+1)); done; echo "running $r"; kill $p; wait`

describe('a WASIX program and the newer members of the browser', () => {
  beforeAll(async () => { app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] }) }, 120_000)
  afterAll(async () => {
    await closeElectronApp(app)
    expect(await assertNoElectronSurvivors()).toEqual([])
  }, 60_000)

  describe('on a site that asks for them', () => {
    beforeAll(async () => { await open(ASKS) }, 120_000)

    it('[app:wasix-multicast-both-ways] hears a multicast group from another program and is heard by it, its own datagram once', async () => {
      if (card === undefined) { console.warn(NO_CARD); return }
      const port = await free()
      const other = createSocket({ type: 'udp4', reuseAddr: true })
      await new Promise<void>((resolve) => { other.bind(port + 1, resolve) })
      other.addMembership(GROUP)
      const heard: string[] = []
      other.on('message', (data) => heard.push(String(data)))
      const id = await start('group', String(port))
      expect(await until(id, ({ text }) => text.includes('\n'))).toBe('joined\n')
      const sender = createSocket('udp4')
      sender.send('from outside', port, GROUP)
      expect(await ended(id)).toBe('joined\ngot from outside\nsent 16\necho of its own once\n')
      expect(heard).toEqual(['from the program'])
      sender.close()
      other.close()
    }, 60_000)

    it.each([['1', 'ECONNRESET'], ['0', 'end']])('connects from the port it bound, and with a linger of zero set (%s) the peer sees %s', async (linger, end) => {
      const server = await peer()
      const from = await free()
      expect(await ended(await start('dial', String(server.port), String(from), linger))).toBe('from the port asked 1\n')
      expect(await server.seen).toEqual({ from, end })
      server.close()
    }, 60_000)

    it('[app:wasix-connect-from-a-port-no-page-may-use] is connected from another port where it bound one no page may connect from', async () => {
      const server = await peer()
      expect(await ended(await start('dial', String(server.port), '1023', '0'))).toBe('from the port asked 1\n')
      const { from, end } = await server.seen
      expect(end).toBe('end')
      expect(from).toBeGreaterThan(1023)
      server.close()
    }, 60_000)

    it('[app:wasix-serves-on-one-address] serves on the address it bound and not on the others, loopback and a network card in turn', async () => {
      if (card === undefined) { console.warn(NO_CARD); return }
      for (const [bound, other] of [['127.0.0.1', card], [card, '127.0.0.1']] as const) {
        const port = await free()
        const id = await start('serve', bound, String(port))
        expect(await until(id, ({ text }) => text.includes('\n')), bound).toBe('listening\n')
        expect(await ask(other, port), `${bound} asked at ${other}`).toBe('ECONNREFUSED')
        expect(await ask(bound, port), bound).toBe(bound)
      }
    }, 90_000)

    it('[app:wasix-programs-past-the-undeclared-limit] runs more programs at once than a site gets without asking, which it declared and was granted', async () => {
      // An empty tab: a program that has ended may hold its memory for a while.
      await open(ASKS)
      expect(await dash(FORKS)).toBe(`running ${AT_ONCE}\n`)
    }, 180_000)

    it('[app:wasix-two-thousand-files] writes, lists and removes two thousand files', async () => {
      await open(ASKS)
      const timed = async (script: string): Promise<string> => {
        const from = Date.now()
        const text = await dash(script)
        console.log(`${Date.now() - from} ms: ${script}`)
        return text
      }
      expect(await timed('mkdir many; cd many; n=0; while [ $n -lt 2000 ]; do echo $n > f$n; n=$((n+1)); done; echo done')).toBe('done\n')
      expect((await timed('ls many | wc -l')).trim()).toBe('2000')
      expect((await timed('ls -l many | wc -l')).trim()).toBe('2001')
      expect((await timed('find many -type f | wc -l')).trim()).toBe('2000')
      expect(await timed('rm -r many; [ -e many ] || echo gone')).toBe('gone\n')
    }, 900_000)
  })

  describe('on a site that does not', () => {
    beforeAll(async () => { await open(PLAIN) }, 120_000)

    it('[app:wasix-multicast-needs-its-grant] joins no group', async () => {
      expect(await ended(await start('group', String(await free())))).toContain('join ENODEV\n')
    }, 60_000)

    it('[app:wasix-programs-undeclared-limit] is refused a program past the sixty-fourth', async () => {
      const text = await dash(FORKS)
      expect(text).toMatch(/fork/i)
      expect(text).not.toContain(`running ${AT_ONCE}`)
    }, 180_000)
  })
})
