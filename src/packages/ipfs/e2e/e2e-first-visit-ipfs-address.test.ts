// A published app first visited at its content address: the `ipfs://<cid>` page loads at once as an ordinary website at
// `https://<cid>.ipfs.orivon`, with its script running and no Node globals or grants, while the question is open. Grant all
// reloads the tab as the app at the same origin, with its grants. The first-visit rules themselves (the order, the refusals, the
// switches) are the core's, proved on a site published under a name; this is the one thing a name does not show, that the
// package's own address form reaches the same question.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-first-visit-ipfs-address.test.ts
import { existsSync } from 'node:fs'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import type { PageFacts } from '../../../../test/web3/first-visit-support.js'
import { pageAt, pinPath, savedGrants, withDeclaredTree } from '../../../../test/web3/first-visit-support.js'

const files = (): Record<string, string> => ({
  'index.html': '<!doctype html><meta charset="utf-8"><title>Content address app</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>Content address app<script src="app.js"></script></body>',
  'app.js': 'document.body.dataset.app = "ran"',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'first.visit.content.address', name: 'Content address app', version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS + 120_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:first-visit-loads-as-a-website-while-asking] asks the first visit of an app typed by its content address, with the page an ordinary website meanwhile, and reloads it as the app at that origin on Grant all', async () => {
  await runPhase('first-visit-ipfs-address', async (check) => {
    const gateway = await startNamedGateway({ allowed: await withDeclaredTree(files()) })
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      const root = gateway.roots['allowed']!
      const origin = `https://${root}.ipfs.orivon`
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway), ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      const running = app
      await stubNativeDialogs(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      const userData = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      const panel = await waitQuestion(running, 60_000)
      const asked = await readQuestion(panel)
      check(`the question names the app by its content address, on its origin line alone (${JSON.stringify(asked.origin)})`, asked.origin === `ipfs://${root}`)
      let website = null as PageFacts | null
      await waitFor(async () => { website = await pageAt(running, `${origin}/`); return website?.ran === 'ran' }, 30_000)
      check(`the page runs as an ordinary website while the question is open: its script ran and it has no Node globals (${JSON.stringify(website)})`, website?.ran === 'ran' && !website.hasProcess)
      check('nothing is pinned or granted yet', savedGrants(userData, origin).length === 0 && !existsSync(pinPath(userData, origin)))

      await answerQuestion(running, 'Grant all')
      let facts = null as PageFacts | null
      await waitFor(async () => { facts = await pageAt(running, `${origin}/`); return facts?.ran === 'ran' && facts.hasProcess }, 30_000)
      check(`the tab reloaded as an app tab with the Node globals, at the same origin (${JSON.stringify(facts)})`, facts?.ran === 'ran' && facts.hasProcess)
      const entered = await waitForTab(chrome, { address: `ipfs://${root}/`, title: 'Content address app' }, 30_000)
      check(`the app opened, shown as its content address (${JSON.stringify(entered.info)})`, entered.ok)
      check('its grants are saved', savedGrants(userData, origin).includes('fs'))
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
