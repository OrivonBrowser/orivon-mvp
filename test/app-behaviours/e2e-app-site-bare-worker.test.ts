// A site that ships a WebAssembly program for its Bare worker in `bare/` gets that worker from `bare-sidecar`, in the
// page's own sandbox. The program here is a small stand-in for `bare.wasm` that the Node shim carries for its own tests
// (src/shim/wasix/tests/fixtures/bare-worker.c of `@orivon/shim`): it does what the shim's start of a worker asks of a
// program, so these rows prove the browser's side without building Bare. e2e-app-bare-worker.test.ts runs the real one.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://site-bare-worker-e2e.orivon.test'
const CHANGED = 'https://site-bare-worker-changed-e2e.orivon.test'
const PLAIN = 'https://site-bare-worker-plain-e2e.orivon.test'
const TITLE = 'site bare worker fixture'
const HTML = `<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body><h1>${TITLE}</h1></body></html>`
const BUNDLE = new TextEncoder().encode('the bundle')

interface Run { readonly ipc: string, readonly output: string, readonly ended: string }

function standIn (): Uint8Array {
  const file = fileURLToPath(new URL('../../node_modules/@orivon/shim/src/shim/wasix/tests/fixtures/bare-worker.generated.json', import.meta.url))
  const built = JSON.parse(readFileSync(file, 'utf8')) as { exceptions: string }
  return new Uint8Array(inflateRawSync(Buffer.from(built.exceptions, 'base64')))
}

/** The `bare/` folder of a site; `served` is what the site answers for the program, `worker.json` naming `named`. */
function siteFiles (named: Uint8Array, served: Uint8Array): Record<string, Uint8Array> {
  const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')
  const worker = {
    format: 1,
    program: { path: 'bare.wasm', sha256: sha256(named) },
    entries: { 'workers/main.js': { path: 'workers/main.js.bundle', sha256: sha256(BUNDLE) } }
  }
  return {
    '/bare/worker.json': new TextEncoder().encode(JSON.stringify(worker)),
    '/bare/bare.wasm': served,
    '/bare/workers/main.js.bundle': BUNDLE
  }
}

function manifestFor (id: string, isolated: boolean): Manifest {
  return {
    orivonApiVersion: 0,
    id: `app.orivon.site-bare-worker-${id}-e2e`,
    name: `site bare worker ${id} e2e fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['app.js', 'bare/worker.json', 'bare/bare.wasm', 'bare/workers/main.js.bundle'],
    ...(isolated ? { crossOriginIsolated: true as const } : {}),
    capabilities: { fs: { quotaBytes: 16 * 1024 * 1024 } }
  }
}

let app: ElectronApplication

async function open (origin: string, manifest: Manifest, files: Record<string, Uint8Array>): Promise<Page> {
  const served = await serveApp(app, origin, manifest, 'fs', {
    '/index.html': new TextEncoder().encode(HTML),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./site-bare-worker-entry.ts', import.meta.url))),
    ...files
  })
  expect(served).toEqual({ granted: true, registered: true })
  const page = await navigateToFixture(app, `${origin}/`, TITLE)
  await waitForPageGlobal(page, 'siteBareE2e')
  return page
}

async function call<T> (view: Page, name: string, ...args: unknown[]): Promise<T> {
  return await view.evaluate(async ([member, given]) => {
    const e2e = (globalThis as unknown as { siteBareE2e: Record<string, (...all: unknown[]) => unknown> }).siteBareE2e
    return await e2e[member as string]!(...(given as unknown[]))
  }, [name, args] as const) as T
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
}, 120_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:site-bare-worker-runs] a site that ships its worker as WebAssembly in bare/ gets it from bare-sidecar, with no other permission than its files: a stream both ways, its standard files, its exit and kill, and a file it writes that the page reads', async () => {
  const program = standIn()
  const view = await open(ORIGIN, manifestFor('runs', true), siteFiles(program, program))
  expect(await call(view, 'isolated')).toBe(true)
  expect(await call(view, 'native')).toBe('denied')

  expect(await call<Run>(view, 'run', [], 'through the worker')).toEqual({ ipc: 'through the worker', output: '', ended: 'exit 0 null' })
  // The program's C library says on standard error that a signal ended it.
  expect(await call<Run>(view, 'run', [], 'until killed', true)).toMatchObject({ ipc: 'until killed', ended: 'exit null SIGTERM' })

  const info = await call<Run>(view, 'run', ['info'])
  expect(info.output).toContain('bundle the bundle')
  expect(info.output).toContain('bundle to write refused')
  expect(info.output).toContain('a file in its folder written')
  expect(info.output).toContain('to stderr')
  expect(await call(view, 'wrote')).toBe('kept')
}, QA_TEST_TIMEOUT_MS)

it('[app:site-bare-worker-changed-program] a program that is not the file bare/worker.json names does not run', async () => {
  const program = standIn()
  const changed = program.slice()
  changed[changed.length - 1] = (changed[changed.length - 1] as number) ^ 1
  const view = await open(CHANGED, manifestFor('changed', true), siteFiles(program, changed))
  const result = await call<Run>(view, 'run', [], 'never read')
  expect(result.ipc).toBe('')
  expect(result.ended).toMatch(/^error .*SHA-256 differs/)
}, QA_TEST_TIMEOUT_MS)

it('[app:site-bare-worker-needs-isolation] in a site that is not cross-origin isolated the start fails and says why', async () => {
  const program = standIn()
  const view = await open(PLAIN, manifestFor('plain', false), siteFiles(program, program))
  expect(await call(view, 'isolated')).toBe(false)
  const result = await call<Run>(view, 'run', [], 'never read')
  expect(result.ipc).toBe('')
  expect(result.ended).toMatch(/^error .*cross-origin isolated/)
}, QA_TEST_TIMEOUT_MS)
