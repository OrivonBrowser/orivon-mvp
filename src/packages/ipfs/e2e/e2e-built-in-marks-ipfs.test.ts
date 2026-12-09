// The IPFS node row of the load order of Loading, drawn with the mark of the service it is and never the letter tile.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-built-in-marks-ipfs.test.ts
import { afterAll, expect, it } from 'vitest'
import { loadOrderMarks } from '../../../../test/support/built-in-marks-support.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('draws a mark ahead of the IPFS node row of the load order', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector('.lo-row')
    expect(await waitFor(async () => (await loadOrderMarks(page)).every((row) => row.loaded), 15_000)).toBe(true)
    expect((await loadOrderMarks(page)).map((row) => row.name)).toEqual(expect.arrayContaining(["Orivon's IPFS node"]))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
