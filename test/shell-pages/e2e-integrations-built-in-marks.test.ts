// The built-ins in the running shell, each drawn with the mark of the service it is and never the letter tile: every search
// engine and network node of a new profile, and the load order of Loading with the stand-ins
// of its record types. The built-ins are the ones the build registers; which marks a package's own rows carry is the spec of that package.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-built-in-marks.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { loadOrderMarks, markedRows, nodeTiles } from '../support/built-in-marks-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { FRESH_ROW_IDS } from '../support/load-order-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('draws the real mark beside every search engine and every network node of a new profile, the letter tile for none', async () => {
  const { app, chrome } = await launchShell()
  try {
    const engines = await markedRows(await openIntegrations(app, chrome, '/type/search'))
    expect(engines.length).toBeGreaterThan(0)
    expect(engines.filter((tile) => tile.tag !== 'img').map((tile) => tile.name)).toEqual([])

    const nodes = await nodeTiles(await openIntegrations(app, chrome, '/type/network-node'))
    expect(nodes.length).toBeGreaterThan(0)
    expect(nodes.filter((tile) => tile.tag !== 'img').map((tile) => tile.name)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws a mark ahead of every source of the load order, the stand-ins of the record types nothing gathers yet included', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector('.lo-row')
    expect(await waitFor(async () => (await loadOrderMarks(page)).every((row) => row.loaded), 15_000)).toBe(true)
    const rows = await loadOrderMarks(page)
    expect(rows.length).toBeGreaterThanOrEqual(FRESH_ROW_IDS.length)
    expect(rows.map((row) => row.name)).toContain('No source yet')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
