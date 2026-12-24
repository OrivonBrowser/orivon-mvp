// A site that serves a WebAssembly program of its own runs it in its page with `child_process.spawn` and `inPage`. The
// program here is a small stand-in the Node shim carries for its own tests (src/shim/wasix/tests/fixtures/held-program.c
// of `orivon-shim`): a stream at descriptor 3, its standard files, a file it is given and its folder, so these rows prove
// the browser's side without building a large program. e2e-app-bare-worker.test.ts runs a real one.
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

const ORIGIN = 'https://site-program-e2e.orivon.test'
const CHANGED = 'https://site-program-changed-e2e.orivon.test'
const CHANGED_FILE = 'https://site-program-changed-file-e2e.orivon.test'
const PLAIN = 'https://site-program-plain-e2e.orivon.test'
const TITLE = 'site program fixture'
const HTML = `<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body><h1>${TITLE}</h1></body></html>`
const SCRIPT = new TextEncoder().encode('the script')

interface Run { readonly ipc: string, readonly output: string, readonly ended: string }

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')

function standIn (): Uint8Array {
  const file = fileURLToPath(new URL('../../node_modules/orivon-shim/src/shim/wasix/tests/fixtures/held-program.generated.json', import.meta.url))
  const built = JSON.parse(readFileSync(file, 'utf8')) as { exceptions: string }
  return new Uint8Array(inflateRawSync(Buffer.from(built.exceptions, 'base64')))
}

const changed = (bytes: Uint8Array): Uint8Array => bytes.map((byte, at) => at === bytes.length - 1 ? byte ^ 1 : byte)

function manifestFor (id: string, isolated: boolean): Manifest {
  return {
    orivonApiVersion: 0,
    id: `app.orivon.site-program-${id}-e2e`,
    name: `site program ${id} e2e fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['app.js', 'tool.wasm', 'data/script'],
    ...(isolated ? { crossOriginIsolated: true as const } : {}),
    capabilities: { fs: { quotaBytes: 16 * 1024 * 1024 } }
  }
}

let app: ElectronApplication

async function open (origin: string, manifest: Manifest, program: Uint8Array, script: Uint8Array): Promise<Page> {
  const served = await serveApp(app, origin, manifest, 'fs', {
    '/index.html': new TextEncoder().encode(HTML),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./site-program-entry.ts', import.meta.url))),
    '/tool.wasm': program,
    '/data/script': script
  })
  expect(served).toEqual({ granted: true, registered: true })
  const page = await navigateToFixture(app, `${origin}/`, TITLE)
  await waitForPageGlobal(page, 'siteProgramE2e')
  return page
}

async function call<T> (view: Page, name: string, ...args: unknown[]): Promise<T> {
  return await view.evaluate(async ([member, given]) => {
    const e2e = (globalThis as unknown as { siteProgramE2e: Record<string, (...all: unknown[]) => unknown> }).siteProgramE2e
    return await e2e[member as string]!(...(given as unknown[]))
  }, [name, args] as const) as T
}

const webContentsCount = async (): Promise<number> => await app.evaluate(({ webContents }) => webContents.getAllWebContents().length)

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
}, 120_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:site-program-runs] a site runs a WebAssembly program it serves with `spawn` and `inPage`, in the page, with no other permission than its files: a stream both ways on descriptor 3, its standard files, its exit and kill, a file it writes that the page reads, and its given file read-only', async () => {
  const program = standIn()
  const hashes = { program: sha256(program), script: sha256(SCRIPT) }
  const view = await open(ORIGIN, manifestFor('runs', true), program, SCRIPT)
  expect(await call(view, 'isolated')).toBe(true)

  expect(await call<Run>(view, 'run', hashes, [], 'through the program')).toEqual({ ipc: 'through the program', output: '', ended: 'exit 0 null, close' })
  // The program's C library says on standard error that a signal ended it.
  expect(await call<Run>(view, 'run', hashes, [], 'until killed', true)).toMatchObject({ ipc: 'until killed', ended: 'exit null SIGTERM, close' })

  const info = await call<Run>(view, 'run', hashes, ['info'])
  expect(info.output).toContain('file the script')
  expect(info.output).toContain('file to write refused')
  expect(info.output).toContain('file to remove refused')
  expect(info.output).toContain('a file in its folder written')
  expect(info.output).toContain('to stderr')
  expect(info.ended).toBe('exit 0 null, close')
  expect(await call(view, 'wrote')).toBe('kept')

  // In the page: a Worker of this page, and no hidden page that a child of the app's would run in.
  const pages = await webContentsCount()
  const workers = view.workers().length
  expect(await call(view, 'hold', hashes)).toBe('waiting')
  expect(view.workers().length).toBeGreaterThan(workers)
  expect(await webContentsCount()).toBe(pages)
  expect(await call(view, 'release')).toBe('exit null SIGTERM')
}, QA_TEST_TIMEOUT_MS)

it('[app:site-program-changed] a program or a given file whose bytes do not have the SHA-256 the start names does not run', async () => {
  const program = standIn()
  const hashes = { program: sha256(program), script: sha256(SCRIPT) }
  const view = await open(CHANGED, manifestFor('changed', true), changed(program), SCRIPT)
  const refused = await call<Run>(view, 'run', hashes, [], 'never read')
  expect(refused.ipc).toBe('')
  expect(refused.output).toBe('')
  expect(refused.ended).toMatch(/^error ENOENT .*SHA-256 differs.*, close$/)

  // The program is as named here and the file it is given is not.
  const second = await open(CHANGED_FILE, manifestFor('changed-file', true), program, changed(SCRIPT))
  const file = await call<Run>(second, 'run', hashes, ['info'])
  expect(file.output).toBe('')
  expect(file.ended).toMatch(/^error ENOENT .*data\/script.*SHA-256 differs.*, close$/)
}, QA_TEST_TIMEOUT_MS)

it('[app:site-program-needs-isolation] in a site that is not cross-origin isolated the start fails and says why', async () => {
  const program = standIn()
  const view = await open(PLAIN, manifestFor('plain', false), program, SCRIPT)
  expect(await call(view, 'isolated')).toBe(false)
  const result = await call<Run>(view, 'run', { program: sha256(program), script: sha256(SCRIPT) }, [], 'never read')
  expect(result.ipc).toBe('')
  expect(result.ended).toMatch(/^error ENOENT .*cross-origin isolated.*, close$/)
}, QA_TEST_TIMEOUT_MS)
