// A site's own Bare worker in a real tab: the page starts `bare/bare.wasm` through `bare-sidecar`, and the two talk.
// The program is large and built elsewhere, so the spec runs only where ORIVON_BARE_WASM names it and
// ORIVON_BARE_BUILD the checkout that built it (its bundler and add-on sources make the worker's bundle).
//
//   ORIVON_BARE_BUILD=<build checkout> ORIVON_BARE_WASM=<build checkout>/dist/bare.wasm npx vitest run \
//     --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-bare-worker.test.ts
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ConsoleMessage, ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp, type ExtraGrant } from '../node-runtime/pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

const BUILD = process.env['ORIVON_BARE_BUILD']
const WASM = process.env['ORIVON_BARE_WASM']
const HERE = BUILD !== undefined && WASM !== undefined
if (!HERE) console.log('e2e-app-bare-worker: skipped, set ORIVON_BARE_BUILD and ORIVON_BARE_WASM')

const ORIGIN = 'https://bare-worker-e2e.orivon.test'
const UNGRANTED = 'https://bare-worker-ungranted-e2e.orivon.test'
const PLAIN = 'https://bare-worker-plain-e2e.orivon.test'
const PORTS = ['40011', '40012', '40013', '40014']
const TITLE = 'bare worker fixture'
const HTML = `<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body><h1>${TITLE}</h1></body></html>`

function manifestFor (id: string, isolated: boolean, udp: boolean): Manifest {
  return {
    orivonApiVersion: 0,
    id: `app.orivon.bare-worker-${id}-e2e`,
    name: `bare worker ${id} e2e fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['app.js', 'bare/worker.json', 'bare/bare.wasm', 'bare/workers/main.js.bundle'],
    ...(isolated ? { crossOriginIsolated: true as const } : {}),
    capabilities: {
      fs: { quotaBytes: 64 * 1024 * 1024 },
      ...(udp ? { net: { udp: { bind: { local: PORTS }, send: PORTS.map((port) => `127.0.0.1:${port}`) } } } : {})
    }
  }
}

/** The `bare/` folder a site ships: the program, one bundle of the worker, and worker.json naming both. */
function siteFiles (build: string, wasm: string): Record<string, Uint8Array> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-bare-'))
  try {
    execFileSync('node', [join(build, 'tests/lay-modules.mjs'), dir, 'bare-fs', 'udx-native', 'rocksdb-native', 'b4a'], { stdio: 'pipe' })
    copyFileSync(fileURLToPath(new URL('./bare-worker/worker.js', import.meta.url)), join(dir, 'worker.js'))
    execFileSync('node', [join(build, 'src/.bundler/node_modules/cmake-bare-bundle/bundle.js'), join(dir, 'worker.js'), join(dir, 'worker.bundle'), join(build, 'bare/addons.json'), 'wasix-wasm32', '0', '0'], { cwd: dir, stdio: 'pipe' })
    const program = readFileSync(wasm)
    const bundle = readFileSync(join(dir, 'worker.bundle'))
    const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')
    const worker = { format: 1, program: { path: 'bare.wasm', sha256: sha256(program) }, entries: { 'workers/main.js': { path: 'workers/main.js.bundle', sha256: sha256(bundle) } }, bare: '1.40.2' }
    return {
      '/bare/worker.json': new TextEncoder().encode(JSON.stringify(worker)),
      '/bare/bare.wasm': program,
      '/bare/workers/main.js.bundle': bundle
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

type Bare = Record<string, (...args: unknown[]) => unknown>

async function call<T> (view: Page, name: string, ...args: unknown[]): Promise<T> {
  return await view.evaluate(async ([member, given]) => {
    const e2e = (globalThis as unknown as { bareE2e: Bare }).bareE2e
    return await e2e[member as string]!(...(given as unknown[]))
  }, [name, args] as const) as T
}

interface Round { first: number, events: string[], argv: unknown }
interface Felt { gap: number, frames: number, late: number, worst: number, ms: number }

describe.skipIf(!HERE)('a site\'s own Bare worker in a tab', () => {
  let app: ElectronApplication
  let view: Page
  let files: Record<string, Uint8Array>
  const errors: string[] = []

  /** A second tab of the same origin, opened by the first. */
  async function secondTab (query: string): Promise<Page> {
    await view.evaluate((url) => { window.open(url, '_blank') }, `${ORIGIN}/${query}`)
    const found = await waitFor(() => app.windows().some((page) => page.url() === `${ORIGIN}/${query}`), 30_000)
    if (!found) throw new Error(`no second tab: ${app.windows().map((page) => page.url()).join(' ')}`)
    const page = app.windows().find((candidate) => candidate.url() === `${ORIGIN}/${query}`) as Page
    await waitForPageGlobal(page, 'bareE2e')
    return page
  }

  async function closeTab (page: Page): Promise<void> {
    await page.evaluate(() => { window.close() }).catch(() => {})
    expect(await waitFor(() => !app.windows().includes(page), 30_000)).toBe(true)
  }

  async function open (origin: string, manifest: Manifest, grants: readonly ExtraGrant[]): Promise<Page> {
    const served = await serveApp(app, origin, manifest, 'fs', {
      '/index.html': new TextEncoder().encode(HTML),
      '/app.js': await bundleForApp(fileURLToPath(new URL('./bare-worker-entry.ts', import.meta.url))),
      ...files
    }, [], grants)
    expect(served).toEqual({ granted: true, registered: true })
    const page = await navigateToFixture(app, `${origin}/`, TITLE)
    page.on('console', (message: ConsoleMessage) => { errors.push(message.text()) })
    page.on('pageerror', (error: Error) => { errors.push(error.message) })
    await waitForPageGlobal(page, 'bareE2e')
    return page
  }

  const udpGrants: readonly ExtraGrant[] = [
    { capability: 'udp.bind.local', patterns: PORTS },
    { capability: 'udp.send', patterns: PORTS.map((port) => `127.0.0.1:${port}`) }
  ]

  /** Where the page's thread spent its time while `work` ran: the functions with the most own time, idle included. */
  async function profiled<T> (page: Page, work: () => Promise<T>): Promise<{ result: T, where: string }> {
    const session = await page.context().newCDPSession(page)
    await session.send('Profiler.enable')
    await session.send('Profiler.setSamplingInterval', { interval: 500 })
    await session.send('Profiler.start')
    const result = await work()
    const { profile } = await session.send('Profiler.stop')
    await session.detach()
    const own = new Map<string, number>()
    const names = new Map(profile.nodes.map((node) => [node.id, `${node.callFrame.functionName || '(anonymous)'}${node.callFrame.url === '' ? '' : ` ${node.callFrame.url.split('/').pop() ?? ''}:${node.callFrame.lineNumber}`}`]))
    profile.samples?.forEach((id, at) => {
      const name = names.get(id) as string
      own.set(name, (own.get(name) ?? 0) + (profile.timeDeltas?.[at] ?? 0))
    })
    const total = [...own.values()].reduce((sum, time) => sum + time, 0)
    const top = (times: Map<string, number>, of: number, most: number): string => [...times].sort((a, b) => b[1] - a[1]).slice(0, most).map(([name, time]) => `${(100 * time / of).toFixed(0)}% ${name}`).join(' | ')
    // The longest stretch the thread never went idle in, and what ran in it.
    let busy = { time: 0, own: new Map<string, number>() }
    let run = { time: 0, own: new Map<string, number>() }
    profile.samples?.forEach((id, at) => {
      const name = names.get(id) as string
      if (name === '(idle)') { run = { time: 0, own: new Map() }; return }
      const delta = profile.timeDeltas?.[at] ?? 0
      run.time += delta
      run.own.set(name, (run.own.get(name) ?? 0) + delta)
      if (run.time > busy.time) busy = run
    })
    return { result, where: `${top(own, total, 10)}\nlongest busy stretch ${(busy.time / 1000).toFixed(0)} ms: ${top(busy.own, busy.time, 8)}` }
  }

  beforeAll(async () => {
    files = siteFiles(BUILD as string, WASM as string)
    app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
    view = await open(ORIGIN, manifestFor('main', true, true), udpGrants)
  }, 240_000)

  afterAll(async () => {
    if (errors.length > 0) console.log(`page console:\n${errors.slice(-30).join('\n')}`)
    await closeElectronApp(app)
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('answers a message, carries 3 MB there and back, sees its argv, and ends with its exit code, then close', async () => {
    const result = await call<{ reply: { argv: string[], got: string }, same: boolean, events: string[], output: string }>(view, 'talk')
    expect(result.reply).toEqual({ argv: ['echo', 'x y', '--flag'], got: 'ping' })
    expect(result.same).toBe(true)
    expect(result.events).toEqual(['exit 7 null', 'close'])
  }, 120_000)

  it('is ended by kill()', async () => {
    const result = await call<{ answered: boolean, again: boolean, events: string[] }>(view, 'kill')
    expect(result).toEqual({ answered: true, again: false, events: ['exit null SIGTERM', 'close'] })
  }, 90_000)

  it('leaves no Worker when its page closes', async () => {
    const other = await secondTab('?closes')
    expect(await call(other, 'udxStart', 'server', 40013, 40012, 1)).toEqual({ listening: true })
    expect(other.workers().length).toBeGreaterThan(0)
    const before = await app.evaluate(({ webContents }) => webContents.getAllWebContents().length)
    await closeTab(other)
    expect(await app.evaluate(({ webContents }) => webContents.getAllWebContents().length)).toBe(before - 1)
    expect(await call<Round>(view, 'round')).toMatchObject({ events: ['exit 7 null', 'close'] })
  }, 120_000)

  // Orivon keeps a socket until its origin's table is dropped, which a closing page does not do (A189 in
  // docs/decisions/resolved-questions.md), so the port the closed page's worker held stays taken while another tab of the
  // site is open. `fails` turns red on the day it is freed: make this an ordinary test then.
  it.fails('frees the UDP port its worker held when its page closes', async () => {
    const other = await secondTab('?holds')
    expect(await call(other, 'udxStart', 'server', 40014, 40011, 1)).toEqual({ listening: true })
    await closeTab(other)
    await view.waitForTimeout(3_000)
    const again = await call(view, 'udxStart', 'server', 40014, 40011, 1)
    await call(view, 'udxKill', 'server')
    expect(again).toEqual({ listening: true })
  }, 120_000)

  it('starts ten times one after the other', async () => {
    const { rounds } = await call<{ rounds: Round[] }>(view, 'many', 10)
    expect(rounds.map((round) => round.events)).toEqual(Array.from({ length: 10 }, () => ['exit 7 null', 'close']))
    console.log(`ten starts, ms to the first answer: ${rounds.map((round) => Math.round(round.first)).join(' ')}`)
  }, 180_000)

  it('shares the app\'s files with the page, both ways, through bare-fs', async () => {
    const result = await call<{ workerRead: string, pageRead: string }>(view, 'files')
    expect(result.workerRead).toBe('written by the page')
    expect(result.pageRead).toBe('written by the worker')
  }, 90_000)

  it('renames over a file that is there, and opens, writes and reads a RocksDB, where the page has kept a mode and a time', async () => {
    expect(await call(view, 'store')).toEqual({ renamed: 'after', there: false, value: 'value', output: '' })
  }, 180_000)

  it('carries 1 MB over a UDX stream between the workers of two tabs, on loopback', async () => {
    const size = 1024 * 1024
    const other = await secondTab('?udx')
    try {
      expect(await call(view, 'udxStart', 'server', 40011, 40012, size)).toEqual({ listening: true })
      const sent = await call<object>(other, 'udxStart', 'client', 40012, 40011, size)
      const received = await call<{ received: number, bad: number, ms: number }>(view, 'udxNext', 'server')
      expect(sent).toMatchObject({ sent: size })
      expect(received).toMatchObject({ received: size, bad: 0 })
      await call(other, 'udxStop', 'client')
      await call(view, 'udxStop', 'server')
    } finally {
      await closeTab(other)
    }
  }, 180_000)

  // Without the grant a loopback bind stays private to the program that made it (the host's rule), so what a site may not
  // do is be reached, or reach another program: a bind on every interface is refused, and nothing crosses.
  it('refuses a port on the network with a plain error, and carries nothing between workers, for a site that holds no grant', async () => {
    const page = await open(UNGRANTED, manifestFor('ungranted', true, false), [])
    const refused = await call<{ error?: string, code?: string }>(page, 'udxStart', 'server', 40013, 40012, 1, '0.0.0.0')
    console.log(`without the grant, a bind on every interface: ${JSON.stringify(refused)}`)
    expect(refused).toEqual({ code: 'EACCES', error: 'permission denied' })
    await call(page, 'udxKill', 'server')
    expect(await call(page, 'udxStart', 'server', 40011, 40012, 1000)).toEqual({ listening: true })
    expect(await call(page, 'udxStart', 'client', 40012, 40011, 1000)).toEqual({ sent: 1000 })
    const client = await call(page, 'udxLater', 'client', 45_000)
    const server = await call<{ nothing?: boolean }>(page, 'udxLater', 'server', 1_000)
    console.log(`without the grant, over loopback: client ${JSON.stringify(client)}, server ${JSON.stringify(server)}`)
    expect(server.nothing).toBe(true)
    view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
    await waitForPageGlobal(view, 'bareE2e')
  }, 180_000)

  it('says why it cannot start in a site that is not cross-origin isolated', async () => {
    const page = await open(PLAIN, manifestFor('plain', false, false), [])
    expect(await call(page, 'isolated')).toBe(false)
    await expect(call(page, 'round')).rejects.toThrow(/cross-origin isolated/)
    view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
    await waitForPageGlobal(view, 'bareE2e')
  }, 120_000)

  it('measures what the page feels while a worker carries 20 MB over UDX and while one writes 2,000 files', async () => {
    const size = 20 * 1024 * 1024
    const felt = async (label: string, work: () => Promise<string>): Promise<void> => {
      await call(view, 'measure')
      const { result: note, where } = await profiled(view, work)
      const result = await call<Felt>(view, 'felt')
      console.log(`${label}: longest task gap ${result.gap.toFixed(0)} ms, ${result.frames} frames in ${result.ms.toFixed(0)} ms, ${result.late} late, worst frame ${result.worst.toFixed(0)} ms. ${note}`)
      console.log(`${label}, the page thread: ${where}`)
    }
    await felt('idle, 5 s', async () => { await view.waitForTimeout(5_000); return '' })

    // The first start in a document also prepares the program on this thread; it is measured apart from the transfer.
    view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
    await waitForPageGlobal(view, 'bareE2e')
    await felt('the first start in a page', async () => `${(await call<Round>(view, 'round')).first.toFixed(0)} ms to the first answer`)
    await felt('a later start', async () => `${(await call<Round>(view, 'round')).first.toFixed(0)} ms to the first answer`)

    // Both workers in the measured tab, which stays the visible one: a hidden tab draws no frames to count.
    await felt('udx 20 MB, both workers in this tab', async () => {
      await call(view, 'udxStart', 'server', 40011, 40012, size)
      await call(view, 'udxStart', 'client', 40012, 40011, size)
      const got = await call<{ received: number, bad: number, ms: number }>(view, 'udxNext', 'server')
      expect(got).toMatchObject({ received: size, bad: 0 })
      return `${(size / 1024 / 1024 / (got.ms / 1000)).toFixed(1)} MB/s`
    })
    await call(view, 'udxStop', 'client')
    await call(view, 'udxStop', 'server')

    await felt('2,000 files by the worker', async () => {
      await call(view, 'filesLoad', 2000)
      const done = await call<{ written: number, ms: number }>(view, 'filesDone')
      expect(done.written).toBe(2000)
      return `${(2000 / (done.ms / 1000)).toFixed(0)} files/s`
    })
    await felt('2,000 files by the page', async () => {
      const done = await call<{ ms: number }>(view, 'pageFiles', 2000)
      return `${(2000 / (done.ms / 1000)).toFixed(0)} files/s`
    })
  }, 600_000)

  it('starts in a fresh tab, then again, and says where the time goes', async () => {
    const page = await secondTab('?timing')
    try {
      const first = await call<Round>(page, 'round')
      const firstSpent = await call<Array<[string, number]>>(page, 'spent')
      const firstCount = firstSpent.length
      const second = await call<Round>(page, 'round')
      const all = await call<Array<[string, number]>>(page, 'spent')
      console.log(`first start ${first.first.toFixed(0)} ms ${JSON.stringify(all.slice(0, firstCount))}`)
      console.log(`second start ${second.first.toFixed(0)} ms ${JSON.stringify(all.slice(firstCount))}`)
    } finally {
      await closeTab(page)
    }
  }, 120_000)
})
