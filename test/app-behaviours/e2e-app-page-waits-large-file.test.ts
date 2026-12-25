// A page whose code waits with `Atomics.wait` answers the file calls of its threads with its own synchronous ones, which carry
// no more than 2 MiB of a file. What such a page starts still writes a file of any size: a program of the site's, run with
// `inPage` (toybox, which the Node shim ships), and a `worker_threads` thread.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://page-waits-large-file-e2e.orivon.test'
const TITLE = 'large file fixture'
const BLOCK = 65_536
/** 5 MiB: past what the page's synchronous calls carry, by enough that the writes go on for a while after it. */
const COUNT = 80
const TOYBOX = gunzipSync(readFileSync(fileURLToPath(new URL('../../node_modules/orivon-shim/src/shim/wasix/programs/toybox.wasm.gz', import.meta.url))))

const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.page-waits-large-file-e2e',
  name: 'large file e2e fixture',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['app.js', 'thread.js', 'toybox.wasm'],
  crossOriginIsolated: true,
  capabilities: { fs: { quotaBytes: 64 * 1024 * 1024 } }
}

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')
const entry = (name: string): string => fileURLToPath(new URL(`./${name}.ts`, import.meta.url))

let app: ElectronApplication
let view: Page

async function call<T> (name: string, ...args: unknown[]): Promise<T> {
  return await view.evaluate(async ([member, given]) => {
    const e2e = (globalThis as unknown as { largeFileE2e: Record<string, (...all: unknown[]) => unknown> }).largeFileE2e
    return await e2e[member as string]!(...(given as unknown[]))
  }, [name, args] as const) as T
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const served = await serveApp(app, ORIGIN, MANIFEST, 'fs', {
    '/index.html': new TextEncoder().encode(`<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body></body></html>`),
    '/app.js': await bundleForApp(entry('page-waits-large-file-entry')),
    '/thread.js': await bundleForApp(entry('page-waits-large-file-thread-entry')),
    '/toybox.wasm': TOYBOX
  })
  expect(served).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'largeFileE2e')
}, 120_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:site-program-writes-past-2-mb] a program run with `inPage`, in a page whose code waits with `Atomics.wait`, writes a file of 5 MB', async () => {
  expect(await call('program', sha256(TOYBOX), COUNT)).toBe('written')
  expect(await call('sizeAndHash', 'by-program')).toEqual([COUNT * BLOCK, sha256(new Uint8Array(COUNT * BLOCK))])
}, QA_TEST_TIMEOUT_MS)

it('[app:node-page-atomics-wait-thread-writes-past-2-mb] a thread of a page that waits with `Atomics.wait` writes a file of 5 MB through one open file', async () => {
  expect(await call('thread', COUNT)).toBe('written')
  const expected = new Uint8Array(COUNT * BLOCK)
  for (let at = 0; at < COUNT; at++) expected.fill(at, at * BLOCK, (at + 1) * BLOCK)
  expect(await call('sizeAndHash', 'by-thread')).toEqual([expected.length, sha256(expected)])
}, QA_TEST_TIMEOUT_MS)
