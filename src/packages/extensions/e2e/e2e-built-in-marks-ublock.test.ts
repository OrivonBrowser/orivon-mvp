// The card of uBlock Origin, the extension a new profile carries from the Default Extensions package, in the Extensions list: it draws the
// extension's own icon.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/extensions/e2e/e2e-built-in-marks-ublock.test.ts
import { afterAll, expect, it } from 'vitest'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('draws the extension\'s own icon on the card of uBlock Origin, which a new profile carries, in the Extensions list', async () => {
  const { app, chrome } = await launchShell({ env: { ORIVON_DEFAULT_PROFILE: 'on' } })
  try {
    const page = await openIntegrations(app, chrome, '/type/extension')
    const card = page.locator('.ext-card', { has: page.locator('.ext-name', { hasText: 'uBlock Origin' }) })
    await card.first().waitFor()
    const icon = card.first().locator('.ext-icon').first()
    expect(await icon.evaluate((tile) => tile instanceof HTMLImageElement)).toBe(true)
    expect(await waitFor(async () => await icon.evaluate((tile) => tile instanceof HTMLImageElement && tile.complete && tile.naturalWidth > 0), 15_000)).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
