// A site of one page with addresses of its own carries a `_redirects` file (specs.ipfs.tech, Web Redirects File):
// opening a deep address shows the page it names, a moved address is redirected, and the address stays where a
// rule rewrites it, also where the rule names a folder with no page of its own. Driven through the test seam's gateway, so nothing leaves the machine.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS + 90_000

/** A router's page: it says which address it was opened at, so a rewrite is told from a redirect. */
const APP = '<!doctype html><meta charset="utf-8"><title>app</title><body><script>document.title = `app at ${location.pathname}`</script></body>'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:site-redirects-file] opens a deep link of a history-routed site, follows its redirect and 404 rules, and lists a folder a rule names', async () => {
  await runPhase('ipfs-redirects', async (check) => {
    const gateway = await startNamedGateway({
      site: {
        _redirects: '/old /new 301\n/gone/* /404.html 404\n/shelf/* /files/ 200\n/* /index.html 200\n',
        'index.html': APP,
        '404.html': '<!doctype html><meta charset="utf-8"><title>own missing page</title>',
        'files/report.txt': 'text'
      }
    })
    const site = gateway.roots['site']!
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway) }
      })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      await clickAddressBarRetrying(chrome, `ipfs://${site}/swap/pool`)
      const deep = await waitForTab(chrome, { title: 'app at /swap/pool' }, 60_000)
      check(`a deep address shows the app, at that address (${JSON.stringify(deep.info)})`, deep.ok)

      await clickAddressBarRetrying(chrome, `ipfs://${site}/old`)
      const moved = await waitForTab(chrome, { title: 'app at /new' }, 60_000)
      check(`a 301 rule moves the address (${JSON.stringify(moved.info)})`, moved.ok)

      await clickAddressBarRetrying(chrome, `ipfs://${site}/gone/away`)
      const missing = await waitForTab(chrome, { title: 'own missing page' }, 60_000)
      check(`a 404 rule shows the site's own page (${JSON.stringify(missing.info)})`, missing.ok)
      const view = findViewShowing(running, chrome, `https://${site}.ipfs.orivon/gone/away`)
      if (view === undefined) throw new Error('no view shows the missing address')
      const status = await evaluateRetrying(view, () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).responseStatus)
      check(`and it is answered 404 (${String(status)})`, status === 404)

      await clickAddressBarRetrying(chrome, `ipfs://${site}/shelf/top`)
      const listed = await waitForTab(chrome, { title: 'Index of /files/' }, 60_000)
      const shelf = findViewShowing(running, chrome, `https://${site}.ipfs.orivon/shelf/top`)
      if (shelf === undefined) throw new Error('no view shows the address whose rule names a folder')
      const links = await evaluateRetrying(shelf, () => [...document.querySelectorAll('a')].map((link) => new URL(link.href).pathname))
      check(`a 200 rule that names a folder lists it, at the address asked for, with links into the folder (${JSON.stringify(listed.info)}, ${JSON.stringify(links)})`, listed.ok && links.includes('/files/report.txt'))

      expect(listed.ok).toBe(true)
      expect(links).toContain('/files/report.txt')
      expect(deep.ok && moved.ok && missing.ok).toBe(true)
      expect(status).toBe(404)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
