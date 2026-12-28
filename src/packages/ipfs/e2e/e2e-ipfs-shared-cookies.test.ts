// Two content addresses are two sites to the person, and to Chromium one: a cookie set for `ipfs.orivon` would be sent
// with every `<cid>.ipfs.orivon` request. Run in the real shell, from blocks the test seam's gateway serves.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 60_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:content-sites-share-no-cookie] a cookie set for every ipfs:// site is not kept, a site\'s own is, and the next site opens', async () => {
  await runPhase('ipfs-shared-cookies', async (check) => {
    const gateway = await startNamedGateway({
      first: { 'index.html': '<!doctype html><meta charset="utf-8"><title>first fixture</title><body>first</body>' },
      second: { 'index.html': '<!doctype html><meta charset="utf-8"><title>second fixture</title><body>second</body>' }
    })
    const first = gateway.roots['first']!
    const second = gateway.roots['second']!
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway), ORIVON_TEST_DOH: `${gateway.url}/dns-query` } })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      check('the verifier host is listening', listening)
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      await clickAddressBarRetrying(chrome, `ipfs://${first}`)
      const opened = await waitForTab(chrome, { address: `ipfs://${first}/`, title: 'first fixture' })
      check(`the first site opens (${JSON.stringify(opened.info)})`, opened.ok)
      const view = findViewShowing(app, chrome, `https://${first}.ipfs.orivon/`)
      if (view === undefined) throw new Error('no view shows the first site')
      // More cookie than a server's header limit takes, set for the parent name, beside one of the site's own.
      await evaluateRetrying(view, () => {
        for (let i = 0; i < 6; i++) document.cookie = `wide${String(i)}=${'x'.repeat(3800)}; Domain=ipfs.orivon; Secure; Max-Age=600`
        document.cookie = 'own=1; Secure; Max-Age=600'
      })
      let kept = ''
      await waitFor(async () => { kept = await evaluateRetrying(view, () => document.cookie); return kept === 'own=1' })
      check(`only the site's own cookie is left (${String(kept.length)} characters)`, kept === 'own=1')

      await clickAddressBarRetrying(chrome, `ipfs://${second}`)
      const next = await waitForTab(chrome, { address: `ipfs://${second}/`, title: 'second fixture' })
      check(`the second site opens (${JSON.stringify(next.info)})`, next.ok)
      const other = findViewShowing(app, chrome, `https://${second}.ipfs.orivon/`)
      if (other === undefined) throw new Error('no view shows the second site')
      const seen = await evaluateRetrying(other, () => document.cookie)
      check(`it is given no cookie of the first (${String(seen.length)} characters)`, seen === '')

      expect(opened.ok && next.ok).toBe(true)
      expect([kept, seen]).toEqual(['own=1', ''])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
