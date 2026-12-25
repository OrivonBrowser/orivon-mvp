// The Worker runtime a child, a fork or a thread starts from, in a bundled app page of a cross-origin isolated app: packed
// in the bundle, or written beside it with the plugin's `workerRuntime: 'file'`; a thread that waits for a thread it has
// just made; and a WASI 0.2 program's connect from the port it bound.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-node-worker-runtime.test.ts
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { orivonShimPlugin } from 'orivon-shim'
import { echoProgram } from 'orivon-shim/wasi/tests/support/programs.js'
import type { Manifest } from '../../src/contracts/index.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'

const RUNTIME_FILES = ['orivon-shim-worker.js', 'orivon-shim-worker-wasix.js']

let app: ElectronApplication
let server: Server
/** The port each connection to the server came from. */
const from: number[] = []
const results: Record<string, any> = {}
const pageBytes: Record<string, number> = {}

/** The app's scripts built as its own build would, with every file the plugin writes beside them. */
async function build (workerRuntime: 'bundle' | 'file'): Promise<Record<string, Uint8Array>> {
  const out = mkdtempSync(join(tmpdir(), 'orivon-worker-runtime-'))
  try {
    for (const [entry, name, format] of [['entry', 'page', 'iife'], ['thread-entry', 'thread', 'esm'], ['fork-entry', 'fork', 'esm']] as const) {
      await esbuild.build({
        entryPoints: [fileURLToPath(new URL(`./node-worker-runtime-${entry}.ts`, import.meta.url))],
        outfile: join(out, `${name}.js`),
        bundle: true,
        minify: true,
        platform: 'browser',
        format,
        target: 'es2022',
        absWorkingDir: fileURLToPath(new URL('../../', import.meta.url)),
        plugins: [orivonShimPlugin({ workerRuntime })],
        logLevel: 'silent'
      })
    }
    const written = readdirSync(out, { recursive: true, withFileTypes: true }).filter((one) => one.isFile())
    return Object.fromEntries(written.map((one) => [`/${relative(out, join(one.parentPath, one.name))}`, new Uint8Array(readFileSync(join(one.parentPath, one.name)))]))
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

/** `files` served as a cross-origin isolated app of its own at `name`, and the page showing it once `probe` is set. */
async function openFixture (name: string, files: Record<string, Uint8Array>, connect: string[] = []): Promise<Page> {
  const origin = `https://node-runtime-${name}-e2e.orivon.test`
  const title = `node runtime ${name} fixture`
  const scripts = connect.length > 0 ? '<script src="/page.js"></script><script src="/wasi.js"></script>' : '<script src="/page.js"></script>'
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: `app.orivon.node-runtime-${name}-e2e`,
    name: title,
    version: '1.0.0',
    entry: 'index.html',
    assets: Object.keys(files).map((path) => path.slice(1)),
    crossOriginIsolated: true,
    capabilities: { fs: { quotaBytes: 8_388_608 }, ...(connect.length > 0 ? { net: { tcp: { connect } } } : {}) }
  }
  const html = `<!doctype html><title>${title}</title><body>${scripts}</body>`
  const served = await serveApp(app, origin, manifest, 'fs', { '/index.html': new TextEncoder().encode(html), ...files }, [], connect.length > 0 ? [{ capability: 'tcp.connect', patterns: connect }] : [])
  expect(served, `the ${name} fixture is granted and registered for serving`).toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${origin}/`, title)
  await waitForPageGlobal(view, 'probe')
  return view
}

/** One call of a fixture's page; one that never settles fails by name instead of taking the hook's time. */
async function call (view: Page, object: 'probe' | 'wasi', name: string, ...args: unknown[]): Promise<any> {
  return await view.evaluate(async ({ object, name, args }) => {
    const target = (window as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[object]!
    return await Promise.race([
      target[name]!(...args),
      new Promise((resolve) => { setTimeout(() => { resolve({ error: `${name} did not settle` }) }, 60_000) })
    ])
  }, { object, name, args })
}

beforeAll(async () => {
  server = createServer((socket) => { from.push(socket.remotePort!); socket.on('error', () => {}); socket.resume() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const serverPort = (server.address() as AddressInfo).port
  const free = createServer()
  await new Promise<void>((resolve) => { free.listen(0, '127.0.0.1', resolve) })
  const bound = (free.address() as AddressInfo).port
  await new Promise<void>((resolve) => { free.close(() => { resolve() }) })

  const wasi = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('./node-wasi-bound-port-entry.ts', import.meta.url))],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    plugins: [orivonShimPlugin()],
    logLevel: 'silent'
  })
  const program: Record<string, Uint8Array> = { '/bin/echo.wasm': echoProgram() }
  const packed: Record<string, Uint8Array> = { ...await build('bundle'), ...program }
  const asFile: Record<string, Uint8Array> = { ...await build('file'), ...program }
  const missing = Object.fromEntries(Object.entries(asFile).filter(([path]) => !RUNTIME_FILES.includes(path.slice(1))))
  pageBytes.bundle = packed['/page.js']!.length
  pageBytes.file = asFile['/page.js']!.length
  results.files = Object.keys(asFile).sort()

  app = (await launchShell()).app
  // The thread that waits goes first in each page, before anything there has unpacked the runtime.
  let view = await openFixture('bundle', { ...packed, '/wasi.js': wasi.outputFiles[0]!.contents }, [`127.0.0.1:${String(serverPort)}`])
  results.bundleWait = await call(view, 'probe', 'thread', 'outer')
  results.connected = await call(view, 'wasi', 'connectFromBound', bound, serverPort)
  results.bound = bound

  view = await openFixture('file', asFile)
  results.fileWait = await call(view, 'probe', 'thread', 'outer')
  results.forked = await call(view, 'probe', 'forked')
  results.thread = await call(view, 'probe', 'thread', 'answer')
  results.sync = await call(view, 'probe', 'sync')

  view = await openFixture('missing', missing)
  results.missing = await call(view, 'probe', 'thread', 'answer')
  results.missingFork = await call(view, 'probe', 'forked')
  results.missingSync = await call(view, 'probe', 'sync')
  results.afterMissing = await call(view, 'probe', 'ping')
}, 600_000)

afterAll(async () => {
  await closeElectronApp(app)
  server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

it('[app:node-worker-runtime-as-a-file] built with workerRuntime \'file\', the page script is small and fork, a worker_threads thread and spawnSync answer', () => {
  expect(results.files).toEqual(expect.arrayContaining(RUNTIME_FILES.map((name) => `/${name}`)))
  expect(results.forked).toEqual({ message: { echoed: 'ping' } })
  expect(results.thread).toBe('answered')
  expect(results.sync).toEqual({ status: 0, stdout: 'from the page' })
  // Minified, this page is 5.5 MB with the runtime in files and 13.7 MB with it packed in.
  expect(pageBytes.file, `packed in: ${String(pageBytes.bundle)}`).toBeLessThan(7_000_000)
}, QA_TEST_TIMEOUT_MS)

it('[app:node-worker-runtime-file-missing-is-named] without the files, a thread fails with an error naming the one it needs, and the page goes on', () => {
  expect(results.missing?.error).toContain('serve orivon-shim-worker.js there')
  // A page's fork and spawnSync need neither file in a tab.
  expect(results.missingFork).toEqual({ message: { echoed: 'ping' } })
  expect(results.missingSync).toEqual({ status: 0, stdout: 'from the page' })
  expect(results.afterMissing).toBe('pong')
}, QA_TEST_TIMEOUT_MS)

it('[app:node-thread-waits-for-a-thread-it-just-made] a thread that makes a thread and waits for it in the same turn wakes, with the runtime packed in and as a file', () => {
  const woke = { answer: 'ok', seen: 1 }
  expect({ packed: results.bundleWait, file: results.fileWait }).toEqual({ packed: woke, file: woke })
}, QA_TEST_TIMEOUT_MS)

it('[app:node-wasi-connects-from-its-bound-port] a WASI 0.2 program\'s bind then connect arrives from the port it bound', async () => {
  expect(results.connected).toEqual({ localPort: results.bound })
  await expect.poll(() => from).toEqual([results.bound])
}, QA_TEST_TIMEOUT_MS)
