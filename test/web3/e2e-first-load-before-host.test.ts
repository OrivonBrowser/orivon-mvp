// An address typed in the first moments after launch, before the verifier host listens, loads: the request waits for the
// host rather than landing on the connection-refused page. The test seam holds the host's start for a few seconds so the
// address is always typed first. The site is published under a name in the web3 update rig and opened by that name.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { launchPhase, startRig } from './app-update-support.js'

// Well under the gate's 10 s bound less a slow host start (~3 s): longer, and a slow machine releases the request before the host listens.
const START_DELAY_MS = 4_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 60_000
/** The name the site is published under, and the origin its page runs at. */
const SITE = 'first-load.eth'
const ORIGIN = `https://${SITE}`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('loads an address typed before the verifier host listens', async () => {
  await runPhase('first-load-before-host', async (check) => {
    const rig = await startRig({
      site: { 'index.html': '<!doctype html><meta charset="utf-8"><title>first load fixture</title><body>first</body>' }
    }, {})
    let app: Awaited<ReturnType<typeof launchPhase>> | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'site' }, startDelayMs: START_DELAY_MS })
      const running = app
      const chrome = findChrome(running)

      const listeningBefore = await running.evaluate(() => (globalThis as { __orivonDevEthFixtures?: { listening: boolean } }).__orivonDevEthFixtures?.listening === true)
      check('the verifier host is not listening yet when the address is typed', !listeningBefore)
      if (listeningBefore) throw new Error('the verifier host listened before the address was typed; the race was not exercised')

      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      let loaded = false
      await waitFor(async () => {
        loaded = (await waitForTab(chrome, { address: shownOnIpfs(`${ORIGIN}/`), title: 'first load fixture' })).ok
        return loaded
      }, START_DELAY_MS + 30_000)
      check('the page loaded rather than landing on the connection-refused page', loaded)
      check('it runs at the https origin serving it', findViewShowing(running, chrome, `${ORIGIN}/`) !== undefined)
      expect(loaded).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
