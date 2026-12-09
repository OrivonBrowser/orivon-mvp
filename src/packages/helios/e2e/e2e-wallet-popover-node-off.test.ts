// The wallet popover when the Ethereum node of the Helios package is off: with nothing answering, the popover says so on a row that leads
// to Settings, where the node is switched on, and closes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-wallet-popover-node-off.test.ts
import { afterAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openPopover, popoverOf, withFixtures } from '../../../../test/support/wallet-popover-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('says the Ethereum node is off when nothing answers and leads to Settings, where it is switched on', async () => {
  await withFixtures(async (fixtures) => {
    const { app, chrome } = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ...fixtures.names.env } })
    try {
      const popover = await openPopover(app, chrome)
      const row = popover.locator('[data-key="node-off"]')
      await row.waitFor({ timeout: 30_000 })
      expect(await row.textContent()).toBe('Ethereum node off')
      await row.click()
      expect(await waitFor(() => app.windows().some((w) => !w.isClosed() && w.url().startsWith('orivon://settings') && w.url().endsWith('/web3')), 15_000)).toBe(true)
      expect(await waitFor(() => popoverOf(app) === undefined)).toBe(true)
    } finally {
      await closeElectron(app)
    }
  })
}, QA_TEST_TIMEOUT_MS)
