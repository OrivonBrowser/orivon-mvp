// A name a protocol integration cannot serve right now, then can: the page that says so offers Try again, and one click loads the name, though the failed attempt
// is remembered for a few seconds against a page's own subrequests. The protocol is the fixture of test/apps/integrations/fixture-protocol/, whose name `down` is
// unavailable until the spec makes its page serve it, as a source that recovers does; nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-protocol-try-again.test.ts
import { afterAll, expect, it } from 'vitest'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findViewShowing, waitForTab } from '../support/smoke-helpers.mjs'
import { inProtocolPage, withFixtureProtocol } from '../integrations/protocol-load-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('offers Try again on the unavailable page, and one click loads the name once its protocol recovers', async () => {
  await runPhase('protocol-try-again', async (check) => {
    await withFixtureProtocol(4_000, async (app, chrome) => {
      await clickAddressBarRetrying(chrome, 'fixproto://down/')
      const failed = await waitForTab(chrome, { title: 'Cannot check this site right now' }, 60_000)
      check(`the tab shows the unavailable page (${JSON.stringify(failed.info)})`, failed.ok)
      const view = findViewShowing(app, chrome, 'https://down.fixproto.orivon/')
      if (view === undefined) throw new Error('no view shows the served origin')
      const control = await evaluateRetrying(view, () => document.querySelector('a.retry')?.textContent ?? null)
      check(`the page offers Try again (${JSON.stringify(control)})`, control === 'Try again')

      // The protocol recovers; the failed attempt is still remembered, and the click is a person's own request.
      const recovered = await inProtocolPage<boolean>(app, '(() => { delete PROBLEMS.down; PROTOCOL_TABLE.down = PROTOCOL_TABLE.hello; return PROBLEMS.down === undefined })()')
      check('the protocol serves the name now', recovered)
      await view.locator('a.retry').click()
      const loaded = await waitForTab(chrome, { address: 'fixproto://down/', title: 'hello' }, 60_000)
      check(`one click on Try again loaded the name (${JSON.stringify(loaded.info)})`, loaded.ok)

      expect(failed.ok).toBe(true)
      expect(control).toBe('Try again')
      expect(recovered).toBe(true)
      expect(loaded.ok).toBe(true)
    })
  })
}, TEST_TIMEOUT_MS)
