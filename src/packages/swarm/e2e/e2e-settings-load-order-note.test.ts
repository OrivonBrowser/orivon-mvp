// Integrations > Loading, in the running shell: the note under the row of the Swarm package says what the package gave it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-settings-load-order-note.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { SWARM_ROW } from '../../../../test/support/load-order-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { prepareWindow } from '../../../../test/support/qa-visual.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const ROWS = '.load-order .lo-row'

it('says under the Swarm row of the Loading ladder what the package gave it', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    await prepareWindow(app)
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector(ROWS)
    expect(await page.locator(`${ROWS}[data-id="${SWARM_ROW}"] .lo-note-text`).textContent()).toBe('Brought by swarm.orivon.eth, which says: "verified"')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
