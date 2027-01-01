// Node's `fs` through the shim: a file opened with O_TRUNC and O_APPEND together is emptied, and every write goes to its
// end. Both the promise calls and the synchronous ones, in the page of a cross-origin isolated app.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-node-fs-emptied-append.test.ts
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'

const ORIGIN = 'https://node-fs-emptied-append-e2e.orivon.test'
const TITLE = 'node fs emptied append fixture'

let app: ElectronApplication
let view: Page

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  const shim = dirname(createRequire(import.meta.url).resolve('orivon-shim/package.json'))
  const files = {
    '/index.html': new TextEncoder().encode(`<!doctype html><title>${TITLE}</title><body><script src="/app.js"></script></body>`),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./node-fs-emptied-append-entry.ts', import.meta.url))),
    '/orivon-shim-sync-agent.js': new Uint8Array(readFileSync(join(shim, 'src/shim/fs/sync-agent-worker.js')))
  }
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.node-fs-emptied-append-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: Object.keys(files).slice(1).map((path) => path.slice(1)), crossOriginIsolated: true, capabilities: { fs: { quotaBytes: 1024 * 1024 } } }
  expect(await serveApp(app, ORIGIN, manifest, 'fs', files)).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'probe')
}, 180_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

it('[app:node-fs-open-empties-and-appends] a file opened with O_TRUNC and O_APPEND together is emptied and then appended to', async () => {
  for (const form of ['async', 'sync'] as const) {
    const read = await view.evaluate(async (kind) => await (window as unknown as { probe: (form: string, name: string) => Promise<string> }).probe(kind, `emptied-${kind}`), form)
    expect(read, form).toBe('first,second')
  }
}, QA_TEST_TIMEOUT_MS)
