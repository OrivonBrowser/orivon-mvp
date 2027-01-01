// An audio worklet made from text, on a site that carries the Node shim's two scripts (`orivon-shim/worklet/page` and
// `.../run`), under the policy Orivon serves a site with: the worklet loads and its processor renders, while a `<script>`
// from a `blob:` address stays refused. Rendered by an OfflineAudioContext, so nothing plays.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-worklet-text.test.ts
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'

const ORIGIN = 'https://worklet-text-e2e.orivon.test'
const TITLE = 'worklet text fixture'

const PROBE_JS = `
const text = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
window.probe = {
  worklet: async () => {
    const context = new OfflineAudioContext(1, 256, 44100)
    const address = text("registerProcessor('half', class extends AudioWorkletProcessor { process (_in, [[out]]) { out.fill(0.5); return true } })")
    try { await context.audioWorklet.addModule(address) } catch (error) { return error.name }
    new AudioWorkletNode(context, 'half').connect(context.destination)
    return (await context.startRendering()).getChannelData(0)[200]
  },
  script: async () => await new Promise((resolve) => {
    const script = document.createElement('script')
    script.onload = () => resolve('loaded')
    script.onerror = () => resolve('refused')
    script.src = text('window.ranFromText = true')
    document.head.append(script)
  })
}`

let app: ElectronApplication
let view: Page

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  const shim = createRequire(import.meta.url)
  const page = `<!doctype html><title>${TITLE}</title><body><script src="/orivon-worklet/page.js"></script><script src="/app.js"></script></body>`
  const files = {
    '/index.html': new TextEncoder().encode(page),
    '/app.js': new TextEncoder().encode(PROBE_JS),
    '/orivon-worklet/page.js': new Uint8Array(readFileSync(shim.resolve('orivon-shim/worklet/page'))),
    '/orivon-worklet/run.js': new Uint8Array(readFileSync(shim.resolve('orivon-shim/worklet/run')))
  }
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.worklet-text-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: Object.keys(files).slice(1).map((path) => path.slice(1)), capabilities: {} }
  expect(await serveApp(app, ORIGIN, manifest, null, files)).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'probe')
}, 180_000)

afterAll(async () => {
  await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const probe = async (name: 'worklet' | 'script'): Promise<unknown> =>
  await view.evaluate(async (call) => await (window as unknown as { probe: Record<string, () => Promise<unknown>> }).probe[call]?.(), name)

it('[app:audio-worklet-from-text] a worklet made from text loads and renders on a site with the two scripts, and a script made from text stays refused', async () => {
  expect(await probe('worklet')).toBe(0.5)
  expect(await probe('script')).toBe('refused')
  expect(await view.evaluate(() => (window as unknown as { ranFromText?: boolean }).ranFromText)).toBeUndefined()
}, QA_TEST_TIMEOUT_MS)
