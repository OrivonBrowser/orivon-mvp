// The Nym package as an installed site, in the real browser, over a stand-in for the mixnet client: the packet's own page, Worker, relay and page of
// its own, with only the client's two files replaced. A stream and a datagram reach the far end through the browser's tunnel server, a name is looked
// up through the tunnel's datagrams, a tunnel that carries nothing is replaced, and the level the person picks reaches the next tunnel.
import { fileURLToPath } from 'node:url'
import { createSocket } from 'node:dgram'
import { mkdirSync } from 'node:fs'
import type { Socket } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SocksClient } from 'socks'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { bundleForApp } from '../../../../test/node-runtime/pinned-app.js'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { devGrant, grantRequest, manifestOf } from '../../../../test/support/web3sites-kept-support.js'
import { waitForChromeView } from '../../../../test/support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { seam } from '../../../../test/integrations/channel-support.js'
import { packet } from '../packet.js'
import { PAGE_SCRIPT_PATH, WORKER_SCRIPT_PATH, GUI_SCRIPT_PATH } from '../paths.js'
import { IDS } from '../gui/ids.js'

const SITE = 'nympkg.eth'
const ORIGIN = `https://${SITE}`
const PACKAGE = 'com.example.nym'
const TUNNEL = integrationPrincipal(ORIGIN, 'nym') ?? ''

/**
 * The exports the client's glue has. A stream says first which level and which instance it came from, and echoes after; a name that begins `silent`
 * is never answered, so the tunnel that looks it up stalls. The first tunnel any Worker sets up fails, as a gateway that does not come up does; the
 * count of set-ups is kept in the origin's cache storage, which the Workers share, and a stream says it after the instance.
 */
const STAND_IN = `
let made = ''
export function initSync () {}
export function main () {}
export async function setupMixTunnel (options) {
  const counts = await caches.open('stand-in')
  const before = Number(await (await counts.match('/stand-in-setups'))?.text() ?? '0')
  await counts.put('/stand-in-setups', new Response(String(before + 1)))
  if (before === 0) throw new Error('the gateway did not come up')
  made = (options.disablePoissonTraffic ? 'balanced' : 'strongest') + ' ' + crypto.randomUUID() + ' ' + before
}
export async function connectTcp (host, port) {
  const inbox = [new TextEncoder().encode(made + ' ' + host + ':' + port + '\\n')]
  let wake
  let closed = false
  return {
    read: async () => { while (inbox.length === 0 && !closed) await new Promise((resolve) => { wake = resolve }); return inbox.shift() ?? null },
    write: async (bytes) => { inbox.push(bytes.slice()); wake?.() },
    close: async () => { closed = true; wake?.() }
  }
}
export async function bindUdp () {
  const inbox = []
  let wake
  return {
    sendTo: async (host, port, bytes) => {
      const data = bytes.slice()
      if (port !== 53) { inbox.push({ data, host, port }); wake?.(); return }
      let end = 12
      let name = ''
      while (data[end] !== 0) { name += new TextDecoder().decode(data.subarray(end + 1, end + 1 + data[end])) + '.'; end += data[end] + 1 }
      if (name.startsWith('silent')) return
      const answer = new Uint8Array([data[0], data[1], 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0, ...data.subarray(12, end + 5), 0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 203, 0, 113, 7])
      inbox.push({ data: answer, host, port })
      wake?.()
    },
    recv: async () => { while (inbox.length === 0) await new Promise((resolve) => { wake = resolve }); return inbox.shift() },
    close: () => {}
  }
}
`

interface Endpoint { readonly port: number, readonly secret: string }

describe('the Nym package in the browser, over a stand-in client', () => {
  let rig: Rig
  let app: ElectronApplication
  let endpoint: Endpoint

  /** A stream as `identity`: the first line the far end says, and the line it echoes. */
  async function stream (identity: string, host: string): Promise<{ readonly first: string, readonly echo: string }> {
    const { socket } = await SocksClient.createConnection({ proxy: { host: '127.0.0.1', port: endpoint.port, type: 5, userId: identity, password: endpoint.secret }, command: 'connect', destination: { host, port: 80 }, timeout: 60_000 })
    try {
      const lines = lineReader(socket)
      const first = await lines()
      socket.write('hello\n')
      return { first, echo: await lines() }
    } finally {
      socket.destroy()
    }
  }

  function lineReader (socket: Socket): () => Promise<string> {
    let held = ''
    let wake: (() => void) | undefined
    socket.on('data', (chunk: Buffer) => { held += chunk.toString(); wake?.() })
    socket.resume()
    return async () => {
      while (!held.includes('\n')) await new Promise<void>((resolve) => { wake = resolve })
      const at = held.indexOf('\n')
      const line = held.slice(0, at)
      held = held.slice(at + 1)
      return line
    }
  }

  beforeAll(async () => {
    const pages = { ...packet.pages }
    const files: Record<string, string | Uint8Array> = Object.fromEntries(Object.entries(pages).map(([path, content]) => [path.slice(1), content]))
    files['smolmix_wasm.js'] = STAND_IN
    files['smolmix_wasm_bg.wasm'] = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])
    for (const [path, source] of Object.entries({ [PAGE_SCRIPT_PATH]: 'integration/page.ts', [WORKER_SCRIPT_PATH]: 'integration/tunnel-worker.ts', [GUI_SCRIPT_PATH]: 'gui/gui.ts' })) {
      files[path.slice(1)] = await bundleForApp(fileURLToPath(new URL(`../${source}`, import.meta.url)))
    }
    const manifest = JSON.parse(packet.manifest(Object.keys(files))) as Record<string, unknown>
    // Only a build's own packet may take a name under `orivon.`.
    files['.well-known/orivon.json'] = JSON.stringify({ ...manifest, id: PACKAGE, name: 'Nym stand-in' })
    rig = await startRig({ v1: await withDeclaredTree(files) }, {})
    app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
    await devGrant(app, grantRequest(ORIGIN, manifestOf(PACKAGE, 'Nym stand-in')))
    expect(await seam(app, 'install', `${ORIGIN}/`, ['nym'])).toMatchObject({ outcome: 'installed' })
    expect(await seam(app, 'start', TUNNEL)).toEqual({ ok: true })
    endpoint = await seam<Endpoint>(app, 'tunnelServer', TUNNEL)
  }, 240_000)

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS).catch(() => {})
    await rig?.close()
    expect(await assertNoElectronSurvivors()).toEqual([])
  }, 120_000)

  it('[app:nym-tunnel-tries-another-gateway] carries a stream through a tunnel in a Worker, giving the client the address it looked up through the tunnel, though the first gateway failed to come up', async () => {
    const got = await stream('alice', 'service.example')
    expect(got.first).toMatch(/^balanced [0-9a-f-]{36} 1 203\.0\.113\.7:80$/)
    expect(got.echo).toBe('hello')
  }, 120_000)

  it('gives each identity a tunnel of its own, and keeps it for the next stream', async () => {
    const instance = async (identity: string): Promise<string> => (await stream(identity, '203.0.113.9')).first.split(' ')[1] ?? ''
    const first = await instance('alice')
    expect(await instance('alice')).toBe(first)
    expect(await instance('bob')).not.toBe(first)
  }, 120_000)

  it('carries a datagram to the far end and back', async () => {
    const udp = createSocket('udp4')
    await new Promise<void>((resolve) => { udp.bind(0, '127.0.0.1', resolve) })
    // `associate` is asked of a client of its own: the library's one-call form takes `connect` alone.
    const client = new SocksClient({ proxy: { host: '127.0.0.1', port: endpoint.port, type: 5, userId: 'alice', password: endpoint.secret }, command: 'associate', destination: { host: '127.0.0.1', port: udp.address().port }, timeout: 60_000 })
    const { socket, remoteHost } = await new Promise<{ socket: Socket, remoteHost?: { port: number } }>((resolve, reject) => {
      client.once('established', resolve)
      client.once('error', reject)
      client.connect()
    })
    try {
      const answered = new Promise<Buffer>((resolve) => { udp.once('message', resolve) })
      udp.send(SocksClient.createUDPFrame({ remoteHost: { host: '198.51.100.1', port: 7 }, data: Buffer.from('ping') }), remoteHost?.port ?? 0, '127.0.0.1')
      const frame = SocksClient.parseUDPFrame(await answered)
      expect([frame.remoteHost.host, frame.remoteHost.port, frame.data.toString()]).toEqual(['198.51.100.1', 7, 'ping'])
    } finally {
      socket.destroy()
      udp.close()
    }
  }, 120_000)

  it('[app:nym-dead-tunnel-is-replaced] replaces a tunnel that carries nothing, so the next stream gets one that works', async () => {
    const before = (await stream('carol', '203.0.113.9')).first.split(' ')[1]
    // The tunnel has opened a stream, so it is replaced at its third stall in a row.
    for (let asked = 0; asked < 3; asked += 1) await expect(stream('carol', `silent${String(asked)}.example`)).rejects.toThrow()
    const after = (await stream('carol', '203.0.113.9')).first.split(' ')[1]
    expect(after).not.toBe(before)
  }, 240_000)

  it('[app:nym-privacy-level-applies] shows the tunnels on the package\'s page, and the level the person picks reaches the next tunnel', async () => {
    const chrome = (await waitForChromeView(app))!
    await openPackagePage(app, chrome, PACKAGE)
    const url = `${ORIGIN}/nym.html`
    await expect.poll(() => drawnPage(app, url) !== undefined, { timeout: 30_000 }).toBe(true)
    const page = drawnPage(app, url) as Page
    await expect.poll(async () => await page.locator(`#${IDS.open}`).textContent(), { timeout: 30_000 }).toMatch(/^\d+ open/)
    const shots = fileURLToPath(new URL('../../../../qa-artifacts/latest/', import.meta.url))
    mkdirSync(shots, { recursive: true })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.screenshot({ path: `${shots}nym-page-${scheme}.png`, fullPage: true })
    }
    await page.locator(`#${IDS.strongest}`).click()
    await expect.poll(async () => await page.locator(`#${IDS.strongest}`).getAttribute('aria-pressed'), { timeout: 15_000 }).toBe('true')
    expect((await stream('alice', '203.0.113.9')).first).toMatch(/^strongest /)
  }, 180_000)
})
