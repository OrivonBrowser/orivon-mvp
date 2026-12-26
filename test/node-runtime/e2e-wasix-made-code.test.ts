// A WASIX program that writes WebAssembly while it runs and has the shim's host install it (`code_slots`, `code_fill` and
// `code_install`), in a real tab under the policy a site is served with. The program is the shim's own fixture: what a made
// function answers is held in the program against the same function as the C compiler made it, which prints "ok".
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-wasix-made-code.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { ProgramResult, WasixE2eApi } from './wasix-programs-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://wasix-made-code-e2e.orivon.test'
const TITLE = 'a program that makes code'
const PROGRAM = '/bin/code-install.wasm'
const FIXTURE = new URL('../../node_modules/orivon-shim/src/shim/wasix/tests/fixtures/code-install.generated.json', import.meta.url)

let app: ElectronApplication
let view: Page

const run = async (part: string): Promise<ProgramResult> => await view.evaluate(
  async ({ program, part }) => await (globalThis as unknown as { wasixE2e: WasixE2eApi }).wasixE2e.run(program, [part]), { program: PROGRAM, part })

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const { exceptions } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { exceptions: string }
  const files = {
    '/index.html': new TextEncoder().encode(`<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body></body></html>`),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./wasix-programs-entry.ts', import.meta.url))),
    [PROGRAM]: new Uint8Array(inflateRawSync(Buffer.from(exceptions, 'base64')))
  }
  const manifest: Manifest = {
    orivonApiVersion: 0, id: 'app.orivon.wasix-made-code-e2e', name: TITLE, version: '1.0.0', entry: 'index.html',
    assets: ['app.js', PROGRAM.slice(1)], crossOriginIsolated: true, capabilities: {}
  }
  expect(await serveApp(app, ORIGIN, manifest, null, files)).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE) as unknown as Page
  await waitForPageGlobal(view as never, 'wasixE2e')
}, 120_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

describe('WebAssembly a program makes while it runs, in a tab', () => {
  it('[app:wasix-program-installs-code] is installed, called, calls the program back and gives its slot back', async () => {
    const { stdout, stderr, code } = await run('basics')
    expect({ lines: stdout.trimEnd().split('\n'), stderr, code }).toEqual({
      lines: ['there: 1', 'slots follow one another: ok', 'installed: 0', 'multiplies: ok', 'calls the program: ok', 'calls through the table: ok',
        'calls made code through the table: ok', 'filled: 0', 'a filled slot: ok', 'in its place: 0', 'made code there: ok', 'the slot beside it: ok', 'given back: ok'],
      stderr: '',
      code: 0
    })
  }, 60_000)

  it('is each thread\'s own: a thousand functions in nine threads', async () => {
    const { stdout, code } = await run('threads')
    expect([stdout, code]).toEqual(['threads running before: ok\nthreads started after: ok\nthe first thread, last: ok\n', 0])
  }, 60_000)
})
