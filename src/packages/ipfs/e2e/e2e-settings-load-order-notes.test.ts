// Integrations > Loading, in the running shell: the note under each row of the IPFS package says who learns what its rows fetch, in the
// words the package gave them: the lookup services too under the node, the gateways under theirs.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-settings-load-order-notes.test.ts
import { afterAll, expect, it } from 'vitest'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE } from '../integration/tests/ipfs-rows.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { prepareWindow } from '../../../../test/support/qa-visual.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const ROWS = '.load-order .lo-row'

it('tells who learns what the IPFS package\'s rows fetch, in the words the package gave them: the lookup services too under the node, the gateways under theirs', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    await prepareWindow(app)
    const page = await openIntegrations(app, chrome, '/loading')
    await page.waitForSelector(ROWS)
    // The names the table draws for the package's two rows are the words the person reads on every other page of the load order.
    expect(await page.locator(`${ROWS}[data-id="${IPFS_NODE}"] .lo-source-name`).textContent()).toBe("Orivon's IPFS node")
    expect(await page.locator(`${ROWS}[data-id="${IPFS_GATEWAYS}"] .lo-source-name`).textContent()).toBe('Public gateways')
    const node = page.locator(`${ROWS}[data-id="${IPFS_NODE}"] .lo-note`)
    const withServices = 'Brought by ipfs.orivon.eth, which says: "verified; the IPFS peers, and the lookup services delegated-ipfs.dev and cid.contact while you allow them, see which content you open"'
    expect(await node.locator('.lo-note-text').textContent()).toBe(withServices)
    expect(await node.getAttribute('title')).toBe(withServices)
    expect(await page.locator(`${ROWS}[data-id="${IPFS_GATEWAYS}"] .lo-note-text`).textContent()).toBe('Brought by ipfs.orivon.eth, which says: "verified; the gateways see which sites you open"')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
