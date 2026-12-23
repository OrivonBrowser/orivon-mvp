// The slot the page's stream builders pass through is never visible to an extension's MAIN-world script
// (src/preload/surface/README.md's Design notes): test/apps/extensions/orivon-caller/main-world.js reads
// Symbol.for('orivon.stream-builders'), and the UDP builder's beside it, at document_start, once the document is parsed and once it has loaded, on an
// ordinary tab of a real, sandboxed Electron where the extension is loaded. It also reads typeof window.orivon, so an
// absent slot cannot be an install that never ran.
//
// RUN THIS WITH: npm run test:e2e, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-stream-builders-slot.test.ts
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, evaluateRetrying, waitFor } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { seedFixture } from '../support/extensions-fixtures.js'

let server: Server | undefined

afterAll(async () => {
  if (server !== undefined) await new Promise<void>((resolve) => { server?.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('leaves no stream-builders slot for a document_start MAIN-world extension script to read, while window.orivon is installed', async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<!doctype html><html><head><title>stream-slot-fixture</title></head><body>stream-slot-fixture</body></html>')
  })
  await new Promise<void>((resolve) => { server?.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('fixture server did not report a port')
  const origin = `http://127.0.0.1:${String(address.port)}`

  await runPhase('the stream-builders slot is invisible to extension code', async (check) => {
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        seedProfile: async (dir) => { seedFixture(dir, 'orivon-caller') },
        sandbox: true
      })
      const loaded = await waitFor(async () => (await (app as NonNullable<typeof app>).evaluate(
        ({ session }) => session.defaultSession.extensions.getAllExtensions().length
      )) === 1)
      check('the fixture extension is loaded into session.defaultSession at boot', loaded)

      const view = await navigateToFixture(app, `${origin}/orivon-fixture/stream-slot`, 'stream-slot-fixture')
      const settled = await waitFor(async () => await evaluateRetrying(view, () => {
        const d = document.documentElement.dataset
        return d.orivonStreamSlot !== undefined && d.orivonStreamSlotLoaded !== undefined
      }))
      check('the extension reported the slot at document_start and after load', settled)
      const seen = await evaluateRetrying(view, () => ({ ...document.documentElement.dataset }))
      check('window.orivon was installed when the extension ran at document_start', seen.orivonStreamSlotOrivon === 'object', JSON.stringify(seen))
      check('the slot is not readable at document_start', seen.orivonStreamSlot === 'undefined', JSON.stringify(seen))
      check('the slot is not readable once the document is parsed', seen.orivonStreamSlotParsed === 'undefined', JSON.stringify(seen))
      check('the slot is not readable once the document has loaded', seen.orivonStreamSlotLoaded === 'undefined', JSON.stringify(seen))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, 120_000)
