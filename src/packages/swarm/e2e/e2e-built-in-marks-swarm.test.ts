// The Swarm node in the list of network nodes of Integrations and the Swarm row of the load order of Loading, drawn with the mark of the
// service they are and never the letter tile.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-built-in-marks-swarm.test.ts
import { afterAll, expect, it } from 'vitest'
import { loadOrderMarks, nodeTiles } from '../../../../test/support/built-in-marks-support.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('draws the real mark beside the Swarm node in the list of network nodes, and ahead of its row of the load order', async () => {
  const { app, chrome } = await launchShell()
  try {
    const nodes = await nodeTiles(await openIntegrations(app, chrome, '/type/network-node'))
    expect(nodes.map((tile) => tile.name)).toEqual(expect.arrayContaining(['Swarm node']))
    expect(nodes.filter((tile) => tile.name === 'Swarm node' && tile.tag !== 'img')).toEqual([])

    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector('.lo-row')
    expect(await waitFor(async () => (await loadOrderMarks(page)).every((row) => row.loaded), 15_000)).toBe(true)
    expect((await loadOrderMarks(page)).map((row) => row.name)).toEqual(expect.arrayContaining(["Orivon's Swarm node"]))
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
