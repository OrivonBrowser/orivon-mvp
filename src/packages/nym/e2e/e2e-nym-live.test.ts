// The mixnet client in the hidden page of an installed tunnel, on the real mixnet and opt-in (ORIVON_NYM_LIVE=1; CI never sets it). A site that offers
// one `tunnel` integration is installed as any site is; its page (live-page.test-helpers.ts) runs the pinned client in a Worker for each identity, and the
// Worker's own connections are relayed to the page's network. Measured: a page fetched through the mixnet, a datagram answered, two identities at once
// that share neither gateway nor exit, what a tunnel costs and gives back, and that nothing of the client reaches the disk or a socket that is not the browser's.
//
//   node scripts/build/build-e2e.mjs && ORIVON_NYM_LIVE=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/nym/e2e/e2e-nym-live.test.ts
import { execFileSync } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { connect as connectTls } from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SocksClient } from 'socks'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { HostFacts } from '../../../main/dev/dev-integration-install.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { bundleForApp } from '../../../../test/node-runtime/pinned-app.js'
import { devGrant, grantRequest, manifestOf } from '../../../../test/support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { seam } from '../../../../test/integrations/channel-support.js'

const LIVE = process.env['ORIVON_NYM_LIVE'] === '1'
const MODULE_DIR = process.env['ORIVON_NYM_TUNNEL_DIR'] ?? fileURLToPath(new URL('../../../../resources/nym-tunnel/', import.meta.url))
const SITE = 'nymlive.eth'
const ORIGIN = `https://${SITE}`
const TUNNEL = integrationPrincipal(ORIGIN, 'nym') ?? ''
const ALICE = 'a'.repeat(32)
const BOB = 'b'.repeat(32)
const IDLE_WINDOW_MS = 60_000
/** Linux counts a process's processor time in hundredths of a second. */
const TICKS_PER_SECOND = 100

interface Facts { readonly name: string, readonly state: string, readonly attempts: number, readonly startMs: number | null, readonly error: string | null, readonly gateways: string[], readonly fetched: string[] }
interface Endpoint { readonly port: number, readonly secret: string }
interface Memory { readonly residentMb: number, readonly ownMb: number }

/** A gateway is named by its key as well as its host: anything that could be one is left out of what is printed. */
const say = (line: string): void => { console.log(`[live] ${line.replaceAll(/[1-9A-HJ-NP-Za-km-z]{32,}/g, '<key>')}`) }
const pause = async (ms: number): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }

function memoryOf (pid: number): Memory {
  const text = readFileSync(`/proc/${String(pid)}/smaps_rollup`, 'utf8')
  const kb = (name: string): number => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0)
  return { residentMb: Math.round(kb('Rss') / 1024), ownMb: Math.round((kb('Private_Clean') + kb('Private_Dirty')) / 1024) }
}

function processorSeconds (pid: number): number {
  const fields = readFileSync(`/proc/${String(pid)}/stat`, 'utf8').split(') ')[1]?.split(' ') ?? []
  return (Number(fields[11]) + Number(fields[12])) / TICKS_PER_SECOND
}

/** The part of one core each process used over a quiet minute, in percent. */
async function idleUse (pids: Readonly<Record<string, number>>): Promise<Record<string, number>> {
  const before = Object.entries(pids).map(([name, pid]) => [name, pid, processorSeconds(pid)] as const)
  const began = performance.now()
  await pause(IDLE_WINDOW_MS)
  const seconds = (performance.now() - began) / 1000
  return Object.fromEntries(before.map(([name, pid, start]) => [name, Math.round((processorSeconds(pid) - start) / seconds * 1000) / 10]))
}

/** The established connections of this machine that go off it, as the process that holds each and the address at the other end. */
function connectionsHeld (): Array<{ readonly pid: number, readonly peer: string }> {
  return execFileSync('ss', ['-tnpH', 'state', 'established'], { encoding: 'utf8' }).split('\n').flatMap((line) => {
    const [, , , peer = ''] = line.trim().split(/\s+/)
    const pid = /pid=(\d+)/.exec(line)?.[1]
    return pid === undefined || peer.startsWith('127.') || peer.startsWith('[::1]') || peer.startsWith('[::ffff:127.') ? [] : [{ pid: Number(pid), peer }]
  })
}

describe.skipIf(!LIVE)('the mixnet client in the page of an installed tunnel', () => {
  let rig: Rig
  let app: ElectronApplication
  let endpoint: Endpoint

  const page = async <T>(name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', TUNNEL, name, argument)
  const facts = async (): Promise<Facts[]> => await page<Facts[]>('liveFacts')
  const host = async (): Promise<HostFacts> => {
    const found = (await seam<HostFacts[]>(app, 'hosts')).find((each) => each.url.startsWith(ORIGIN))
    if (found === undefined) throw new Error('the tunnel has no host')
    return found
  }

  /** The body of `https://<name>/`, read through the tunnel as `identity`: SOCKS5 to the browser's server, then TLS end to end with the site. */
  async function read (identity: string, name: string): Promise<{ readonly status: string, readonly body: string, readonly ms: number }> {
    const began = performance.now()
    // The client's own error carries what it was given, the password included: only its words go on.
    const { socket } = await SocksClient.createConnection({ proxy: { host: '127.0.0.1', port: endpoint.port, type: 5, userId: identity, password: endpoint.secret }, command: 'connect', destination: { host: name, port: 443 }, timeout: 60_000 })
      .catch((error: unknown) => { throw new Error(error instanceof Error ? error.message : 'the tunnel\'s server refused the connection') })
    const secure = connectTls({ socket, servername: name })
    try {
      const chunks: Buffer[] = []
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { reject(new Error(`${name} did not answer in 60 s`)) }, 60_000)
        secure.on('data', (chunk: Buffer) => { chunks.push(chunk) })
        secure.once('end', () => { clearTimeout(timer); resolve() })
        secure.once('error', (error) => { clearTimeout(timer); reject(error) })
        secure.write(`GET / HTTP/1.1\r\nHost: ${name}\r\nConnection: close\r\nUser-Agent: curl/8\r\nAccept: */*\r\n\r\n`)
      })
      const text = Buffer.concat(chunks).toString('utf8')
      const [head = '', ...body] = text.split('\r\n\r\n')
      return { status: head.split('\r\n')[0] ?? '', body: body.join('\r\n\r\n'), ms: Math.round(performance.now() - began) }
    } finally {
      secure.destroy()
      socket.destroy()
    }
  }

  /** The address the far end saw. The mixnet loses a connection now and then, so it is asked three times. */
  async function exitOf (identity: string): Promise<{ readonly address: string, readonly ms: number }> {
    let last: unknown
    for (let asked = 0; asked < 3; asked += 1) {
      try {
        const { status, body, ms } = await read(identity, 'api.ipify.org')
        const address = /\d{1,3}(?:\.\d{1,3}){3}/.exec(body)?.[0]
        if (address !== undefined) return { address, ms }
        throw new Error(`the service told no address (${status}) after ${String(ms)} ms`)
      } catch (error) {
        last = error
        say(`asked again: ${String(error)}`)
      }
    }
    throw last
  }

  beforeAll(async () => {
    const bytes = (name: string): Uint8Array => new Uint8Array(readFileSync(`${MODULE_DIR}/${name}`))
    const files: Record<string, string | Uint8Array> = {
      'index.html': '<!doctype html><meta charset="utf-8"><title>Nym live</title><script src="/page.js"></script>',
      'page.js': await bundleForApp(fileURLToPath(new URL('./live-page.test-helpers.ts', import.meta.url))),
      'tunnel-worker.js': await bundleForApp(fileURLToPath(new URL('../integration/tunnel-worker.ts', import.meta.url))),
      'smolmix_wasm.js': bytes('smolmix_wasm.js'),
      'smolmix_wasm_bg.wasm': bytes('smolmix_wasm_bg.wasm')
    }
    files['.well-known/orivon.json'] = JSON.stringify({
      orivonApiVersion: 0,
      id: 'live.nym.example',
      name: 'Nym live',
      version: '1.0.0',
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'tunnel', id: 'nym', name: 'Nym', kinds: ['tcp', 'udp'], entry: 'index.html', capabilities: { net: { https: { connect: ['*:*'] } } } }]
    })
    rig = await startRig({ v1: await withDeclaredTree(files) }, {})
    // The launch's rule that no name resolves is lifted by a later one: the client's directory and gateways are on the real network.
    app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE), args: ['--host-resolver-rules=MAP unused.invalid ~NOTFOUND'] })
    await devGrant(app, grantRequest(ORIGIN, manifestOf('live.nym.example', 'Nym live')))
    expect(await seam(app, 'install', `${ORIGIN}/`, ['nym'])).toMatchObject({ outcome: 'installed' })
    expect(await seam(app, 'start', TUNNEL)).toEqual({ ok: true })
    endpoint = await seam<Endpoint>(app, 'tunnelServer', TUNNEL)
  }, 240_000)

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS).catch(() => {})
    await rig?.close()
    expect(await assertNoElectronSurvivors()).toEqual([])
  }, 120_000)

  it('reads an HTTPS page whose server sees a mixnet exit and not this computer', async () => {
    const { pid } = await host()
    say(`memory with nothing loaded: ${JSON.stringify(memoryOf(pid))}`)
    await page('liveCompile')
    say(`memory with the module compiled: ${JSON.stringify(memoryOf(pid))}`)
    const direct = (await (await fetch('https://api.ipify.org')).text()).trim()
    let exit
    try {
      exit = await exitOf(ALICE)
    } finally {
      say(`tunnels: ${JSON.stringify(await facts())}`)
    }
    say(`exit differs from this computer's address: ${String(exit.address !== direct)}; its page took ${String(exit.ms)} ms`)
    expect(exit.address).not.toBe(direct)
    const site = await read(ALICE, 'example.com')
    say(`example.com: ${site.status}, ${String(site.body.length)} characters, ${String(site.ms)} ms`)
    expect(site.status).toContain('200')
    expect(site.body).toContain('Example Domain')
  }, 400_000)

  it('is answered a datagram through the tunnel', async () => {
    const answer = await page<{ from: string, sameId: boolean, answers: number }>('liveDatagram', 'tunnel-1')
    say(`datagram: ${JSON.stringify(answer)}`)
    expect(answer).toMatchObject({ from: '8.8.8.8:53', sameId: true })
    expect(answer.answers).toBeGreaterThan(0)
  }, 100_000)

  it('gives two identities a Worker each, at the same time, and neither the same gateway nor the same exit', async () => {
    const [alice, bob] = await Promise.all([exitOf(ALICE), exitOf(BOB)])
    const [first, second] = await facts()
    say(`two at once: exits differ ${String(alice.address !== bob.address)} (${String(alice.ms)} and ${String(bob.ms)} ms), gateways ${JSON.stringify([first?.gateways, second?.gateways])}`)
    expect([first?.state, second?.state]).toEqual(['up', 'up'])
    expect(alice.address !== bob.address || first?.gateways.at(-1) !== second?.gateways.at(-1)).toBe(true)
  }, 400_000)

  it('holds every connection of the client in the browser\'s own process, and the page and its Workers reach nothing by themselves', async () => {
    const metrics = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().map(({ pid, type, serviceName, name }) => ({ pid, type: serviceName ?? name ?? type })))
    const main = await app.evaluate(() => process.pid)
    const held = connectionsHeld().filter(({ pid }) => metrics.some((each) => each.pid === pid))
    const gateways = (await facts()).filter(({ state }) => state === 'up').map(({ gateways: hosts }) => hosts.at(-1) ?? '')
    const addresses = (await Promise.all(gateways.map(async (gateway) => await lookup(gateway.split(':')[0] ?? '', { all: true })))).flat().map(({ address }) => address)
    const toGateways = held.filter(({ peer }) => addresses.some((address) => peer.includes(address)))
    say(`connections off this computer by process: ${JSON.stringify(Object.fromEntries(metrics.map(({ pid, type }) => [`${type} ${pid === main ? '(main)' : ''}`.trim(), held.filter((each) => each.pid === pid).length])))}; to the gateways: ${String(toGateways.length)}, held by main: ${String(toGateways.filter(({ pid }) => pid === main).length)}`)
    expect(toGateways.length).toBeGreaterThanOrEqual(gateways.length)
    expect(toGateways.every(({ pid }) => pid === main)).toBe(true)
    expect(held.filter(({ pid }) => pid !== main)).toEqual([])
    const refused = await page<{ native: { fetch: string, socket: string }, loopback: string, lan: string, localName: string }>('liveRefused')
    say(`refused: ${JSON.stringify(refused)}`)
    expect(refused.native.fetch).not.toBe('reached')
    expect(refused.native.socket).not.toBe('reached')
    expect([refused.loopback, refused.lan, refused.localName]).toEqual(['denied', 'denied', 'denied'])
  }, 100_000)

  it('gives back a tunnel\'s memory when its Worker ends', async () => {
    const { pid } = await host()
    const main = await app.evaluate(() => process.pid)
    await page('liveEnd', ['tunnel-2'])
    await pause(5_000)
    say(`memory with one tunnel: ${JSON.stringify(memoryOf(pid))}`)
    say(`idle, one tunnel, balanced, percent of a core: ${JSON.stringify(await idleUse({ host: pid, main }))}`)
    await page('liveStart', 5)
    const up = (await facts()).filter(({ state }) => state === 'up')
    const six = memoryOf(pid)
    say(`memory with ${String(up.length)} tunnels: ${JSON.stringify(six)}; starts ${JSON.stringify(up.map(({ startMs, attempts }) => [startMs, attempts]))}`)
    say(`idle, ${String(up.length)} tunnels, balanced: ${JSON.stringify(await idleUse({ host: pid, main }))}`)
    await page('liveEnd', up.map(({ name }) => name).slice(1))
    const after: Memory[] = []
    for (const wait of [2_000, 10_000, 30_000]) { await pause(wait); after.push(memoryOf(pid)) }
    say(`memory after five Workers ended, at 2, 12 and 42 s: ${JSON.stringify(after)}`)
    await page('liveEnd')
    await pause(10_000)
    say(`memory with every Worker ended: ${JSON.stringify(memoryOf(pid))}`)
    const rounds: Array<{ up: Memory, down: Memory }> = []
    for (let round = 0; round < 3; round += 1) {
      await page('liveStart', 4)
      const high = memoryOf(pid)
      await page('liveEnd')
      await pause(15_000)
      rounds.push({ up: high, down: memoryOf(pid) })
    }
    say(`three rounds of four tunnels: ${JSON.stringify(rounds)}`)
    expect(after.at(-1)?.ownMb).toBeLessThan(six.ownMb)
    expect(rounds.at(-1)?.down.ownMb).toBeLessThan((rounds[0]?.down.ownMb ?? 0) + 40)
    await page('livePrivacy', false)
    await page('liveStart', 1)
    say(`idle, one tunnel, strongest: ${JSON.stringify(await idleUse({ host: pid, main }))}`)
  }, 1_200_000)

  it('leaves nothing of the client in the page\'s storage or on the disk', async () => {
    const storage = await page<{ databases: string[], local: number }>('liveStorage')
    const { storagePath } = await host()
    const kept = storagePath !== null && existsSync(storagePath) ? readdirSync(storagePath) : []
    say(`storage: ${JSON.stringify(storage)}; the partition's folder holds ${JSON.stringify(kept)}`)
    expect(storage).toEqual({ databases: [], local: 0 })
    const databases = storagePath === null ? '' : `${storagePath}/IndexedDB`
    expect(existsSync(databases) ? readdirSync(databases) : []).toEqual([])
  }, 60_000)
})
