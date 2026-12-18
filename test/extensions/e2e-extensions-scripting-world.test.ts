// Content scripts a service worker registers at run time with
// chrome.scripting.registerContentScripts, in the page's own world (MAIN) and
// in the isolated one. A content blocker registers its scriptlets this way.
// Fixture: test/apps/extensions/scripting-world/.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extensions-scripting-world.test.ts
import { afterAll, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { seedFixture } from '../support/extensions-fixtures.js'

let server: Server | undefined

afterAll(async () => {
  if (server !== undefined) await new Promise<void>((resolve) => { server?.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const SW_SETTLE_MS = 8_000
const TEST_TIMEOUT_MS = 120_000

it('runs a content script registered at run time in the page\'s own world and another in the isolated one', async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<!doctype html><title>scripting-world-fixture</title><body>fixture</body>')
  })
  await new Promise<void>((resolve) => { server?.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('fixture server did not report a port')
  const fixtureUrl = `http://127.0.0.1:${String(address.port)}/`

  await runPhase('extensions scripting world', async (check) => {
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], seedProfile: async (dir) => { seedFixture(dir, 'scripting-world') }, sandbox: true })
      await new Promise((resolve) => setTimeout(resolve, SW_SETTLE_MS))

      const view = await navigateToFixture(app, fixtureUrl, 'scripting-world-fixture')
      const attributes = await waitFor(async () => await evaluateRetrying(view, () =>
        document.documentElement.getAttribute('data-isolated-world') === 'ran'
      ), 10_000).catch(() => false)
      check('the isolated-world script ran', attributes)
      const seen = await evaluateRetrying(view, () => ({
        mainAttribute: document.documentElement.getAttribute('data-main-world'),
        mainGlobal: (window as unknown as { __markedFromMainWorld?: boolean }).__markedFromMainWorld === true,
        isolatedGlobal: (window as unknown as { __markedFromIsolatedWorld?: boolean }).__markedFromIsolatedWorld === true
      }))
      check('the MAIN-world script ran and set a global the page can read', seen.mainGlobal, JSON.stringify(seen))
      check('the isolated script\'s global stays out of the page', !seen.isolatedGlobal, JSON.stringify(seen))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS)
