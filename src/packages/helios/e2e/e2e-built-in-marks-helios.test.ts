// The Helios node in the list of network nodes of Integrations, drawn with the mark of the service it is and never the letter tile.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-built-in-marks-helios.test.ts
import { afterAll, expect, it } from 'vitest'
import { nodeTiles } from '../../../../test/support/built-in-marks-support.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('draws the real mark beside the Helios node in the list of network nodes', async () => {
  const { app, chrome } = await launchShell()
  try {
    const nodes = await nodeTiles(await openIntegrations(app, chrome, '/type/network-node'))
    expect(nodes.map((tile) => tile.name)).toEqual(expect.arrayContaining(['Helios']))
    expect(nodes.filter((tile) => tile.name === 'Helios' && tile.tag !== 'img')).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
