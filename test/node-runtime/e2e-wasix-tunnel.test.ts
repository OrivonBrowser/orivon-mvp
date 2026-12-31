// An installed app's WASIX program, where the person set the app to a tunnel, reaches a peer only through it: its sockets and datagrams go to the proxy, and what
// a tunnel does not carry (a look-up on this computer, a listener on its network) is refused at once. The program's connections go
// to this computer's LAN address, which a direct socket reaches (a counting server listens there) and the SOCKS5 fixture maps elsewhere.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-wasix-tunnel.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSocket } from 'node:dgram'
import { readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import type { ElectronApplication, Page } from 'playwright'
import type { CapabilityKind, Manifest } from '../../src/contracts/index.js'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { counting, countingDatagrams, HERE, openSite } from '../app-behaviours/tab-tunnel-support.js'
import type { Counting, CountingDatagrams } from '../app-behaviours/tab-tunnel-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openWeb3site } from '../support/web3sites-support.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { GrantsApi } from './wasix-grants-entry.js'

const APP = 'https://wasix-tunnel-e2e.orivon.test'
const built = JSON.parse(readFileSync(new URL('./wasix-grants.generated.json', import.meta.url), 'utf8')) as { fork: string }

let socks: Socks5Fixture
let direct: Counting
let through: Counting
let loopback: Counting
let directUdp: CountingDatagrams
let throughUdp: CountingDatagrams
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  ;[direct, through, loopback] = [await counting(), await counting(), await counting()]
  ;[directUdp, throughUdp] = [await countingDatagrams(), await countingDatagrams()]
  const to = (port: number): { host: string, port: number } => ({ host: '127.0.0.1', port })
  socks = await startSocks5Fixture({
    preferAuth: true,
    refuseUnmapped: true,
    names: { [`${String(HERE)}:${String(direct.port)}`]: to(through.port), [`${String(HERE)}:${String(directUdp.port)}`]: to(throughUdp.port) }
  })
  ;({ app, chrome } = await launchShell({
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
    seedProfile: async (userDataDir) => { writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } })) }
  }) as never)
}, 180_000)

afterAll(async () => {
  await closeElectron(app)
  for (const one of [direct, through, loopback, directUdp, throughUdp, socks]) await one.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const reach = async (port: number, host: string): Promise<string> => await new Promise((resolve) => {
  const socket = connect(port, host, () => { resolve('reached'); socket.destroy() })
  socket.on('error', (error: NodeJS.ErrnoException) => { resolve(error.code ?? 'error') })
})

type G = { grants: GrantsApi }

describe('a WASIX program of an app set to a tunnel', () => {
  it('[app:wasix-program-through-the-tunnel] reaches a peer only through the tunnel, from a thread, a fork and a spawned program too', async () => {
    const connect = [`${String(HERE)}:${String(direct.port)}`, `localhost:${String(loopback.port)}`, `peer.tunnel.test:${String(direct.port)}`]
    const send = [`${String(HERE)}:${String(directUdp.port)}`]
    const ports = ['1024-65535']
    const capabilities: Manifest['capabilities'] = { fs: { quotaBytes: 1_048_576 }, net: { tcp: { connect, listen: { local: ports, network: ports } }, udp: { bind: { local: ports, network: ports }, send, discovery: true } } }
    const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.wasix-tunnel-e2e', name: 'wasix tunnel', version: '1.0.0', entry: 'index.html', assets: ['app.js', 'bin/fork.wasm', 'bin/main.wasm'], crossOriginIsolated: true, capabilities }
    const html = new TextEncoder().encode('<!doctype html><title>wasix tunnel</title><script src="/app.js"></script>')
    const wasm = new Uint8Array(inflateRawSync(Buffer.from(built.fork, 'base64')))
    const grants: Array<{ capability: CapabilityKind, patterns: readonly string[] }> = [
      { capability: 'fs', patterns: [] }, { capability: 'tcp.connect', patterns: connect }, { capability: 'udp.send', patterns: send }, { capability: 'udp.bind.local', patterns: ports },
      { capability: 'udp.bind.network', patterns: ports }, { capability: 'tcp.listen.local', patterns: ports }, { capability: 'tcp.listen.network', patterns: ports }, { capability: 'udp.discovery', patterns: [] }
    ]
    expect((await serveApp(app, APP, manifest, null, { '/index.html': html, '/app.js': await bundleForApp(fileURLToPath(new URL('./wasix-grants-entry.ts', import.meta.url))), '/bin/fork.wasm': wasm, '/bin/main.wasm': wasm }, [], grants)).registered).toBe(true)
    // An installed app has a tunnel of its own, set in Settings > Web3sites as a person sets it.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/apps') })
    expect(await waitFor(() => app.windows().some((one) => one.url().startsWith('orivon://settings')))).toBe(true)
    const settings = app.windows().find((one) => one.url().startsWith('orivon://settings')) as Page
    await openWeb3site(settings, 'wasix-tunnel-e2e')
    const choice = 'li.w3s-site:has-text("wasix-tunnel-e2e") .app-route select'
    await settings.waitForSelector(choice)
    await settings.locator(choice).selectOption('socks5')
    expect(await waitFor(async () => await settings.locator(choice).inputValue() === 'socks5')).toBe(true)
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    const view = await openSite(app, chrome, `${APP}/`, 'wasix tunnel', 'grants')
    const logs: string[] = []
    view.on('console', (message) => { logs.push(`${message.type()}: ${message.text().slice(0, 300)}`) })
    const id = await view.evaluate(() => (globalThis as unknown as G).grants.start('/bin/fork.wasm'))
    expect(await view.evaluate((id) => (globalThis as unknown as G).grants.line(id, 30_000), id)).toBe('ready')
    let heard = 0
    const group = createSocket({ type: 'udp4', reuseAddr: true })
    group.on('message', () => { heard++ })
    await new Promise<void>((resolve) => { group.bind(20034, resolve) })
    for (const card of Object.values(networkInterfaces()).flat()) if (card?.family === 'IPv4') try { group.addMembership('239.7.7.4', card.address) } catch {}
    const run = async (command: string): Promise<string> => {
      const from = Date.now()
      const said = await view.evaluate(({ id, command }) => (globalThis as unknown as G).grants.send(id, command), { id, command })
      console.log(`  ${String(Date.now() - from).padStart(5)} ms  ${command} => ${said}`)
      return said
    }
    const here = `${String(HERE)} ${String(direct.port)}`
    const udp = `${String(HERE)} ${String(directUdp.port)}`
    const got: Record<string, string> = {}
    for (const op of [`tcp ${here}`, `tcpb ${here}`, `thread tcp ${here}`, `fork tcp ${here}`, `spawn tcp ${here}`, `udp ${udp}`, `udpc ${udp}`, 'ubind 0.0.0.0 0', `usend ${udp}`, 'urecv',
      'name peer.tunnel.test', 'name localhost', 'ghbn peer.tunnel.test', 'resq peer.tunnel.test', 'rname 192.0.2.1', 'ifs', `tcp 127.0.0.1 ${loopback.port}`, `tcp localhost ${loopback.port}`, 'listen 0.0.0.0 20031', 'listen 127.0.0.1 20032', 'self 20032', 'ubind 0.0.0.0 20033', 'udp 239.7.7.4 20034', `udp 255.255.255.255 20034`, 'mc 239.7.7.4 20036']) {
      got[op] = await run(op)
      expect(got[op], op).not.toContain('HUNG')
    }
    // A listener the program asked for on every address is this computer's own at most, never its network's, and nothing it sends to a group is heard here.
    expect(await reach(20031, String(HERE))).toBe('ECONNREFUSED')
    console.log('joined heard', heard)
    await new Promise((resolve) => { setTimeout(resolve, 1000) })
    console.log(logs.filter((one) => !one.includes('Electron Security')).join('\n'))
    group.close()
    expect(heard, 'nor does a datagram to a group leave this computer directly').toBe(0)
    console.log('direct', direct.connections(), directUdp.hits(), 'through', through.connections(), throughUdp.hits(), 'loopback', loopback.connections(), 'socks', JSON.stringify(socks.requests.map((r) => `${r.command} ${r.destination}:${String(r.port)}`)))
    expect({ tcp: direct.connections(), udp: directUdp.hits() }, 'nothing reaches the peer directly').toEqual({ tcp: 0, udp: 0 })
    expect(through.connections()).toBeGreaterThanOrEqual(5)
    for (const op of [`tcp ${here}`, `thread tcp ${here}`]) expect(got[op], op).toContain('connect ok')
    expect(got[`fork tcp ${here}`]).toContain('connect ok')
    expect(got[`spawn tcp ${here}`]).toContain('connect ok')
    for (const op of ['name peer.tunnel.test', 'ghbn peer.tunnel.test']) expect(got[op], op).not.toContain(' ok')
  }, 300_000)
})
