// A site of forty small files read from the node: how many block reads are open at the node at once. A fixture that answers each block after a
// moment stands in for the node (the test seam), so what is counted is what the reader and its loopback connections let through together.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { everyDeclaredNameEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'

const FILES = 40
const BLOCK_DELAY_MS = 150
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 120_000

const scripts = Array.from({ length: FILES - 1 }, (_, i) => `f${String(i)}.js`)
const SITE: Record<string, string> = Object.fromEntries([
  ['index.html', `<!doctype html><meta charset="utf-8"><title>loading</title>${scripts.map((name) => `<script src="${name}" defer></script>`).join('')}<script>addEventListener('load', () => { document.title = 'all ' + window.loaded + ' loaded' })</script>`],
  ...scripts.map((name, i) => [name, `window.loaded = (window.loaded || 0) + 1 // ${String(i)}`])
])

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[ipfs-reads-at-once] reads a site of forty files with more than four block requests open at the node at once', async () => {
  await runPhase('ipfs-reads-at-once', async (check) => {
    const node = await startNamedGateway({ site: SITE }, { blockDelayMs: BLOCK_DELAY_MS })
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'many.eth': `ipfs://${node.roots['site']!}` }),
          ...everyDeclaredNameEnv(node),
          ORIVON_TEST_DOH: `${node.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: node.url
        }
      })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      const started = Date.now()
      await clickAddressBarRetrying(chrome, 'ipfs://many.eth/')
      const loaded = await waitForTab(chrome, { address: 'ipfs://many.eth/', title: `all ${String(FILES - 1)} loaded` }, 90_000)
      check(`every file of the site loaded (${JSON.stringify(loaded.info)})`, loaded.ok)
      console.log(`site of ${String(FILES)} files loaded in ${String(Date.now() - started)} ms, most block requests open at once: ${String(node.blockPeak())}`)
      check(`more than four block requests were open at the node at once (${String(node.blockPeak())})`, node.blockPeak() > 4)
      expect(node.blockPeak()).toBeGreaterThan(4)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
    }
  })
}, TEST_TIMEOUT_MS)
