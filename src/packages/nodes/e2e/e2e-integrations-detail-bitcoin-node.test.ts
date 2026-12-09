// The page of the Bitcoin node the browser ships, in the running shell: read as an installed node's, its rating is the Web3 Score's
// and not rated until it judges it, and it is an added row like any other, so the person may remove it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/nodes/e2e/e2e-integrations-detail-bitcoin-node.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { BITCOIN_DECLARATION_ID, NODES_ORIGIN } from '../integration/declaration.js'
import { leaveBitcoinUnprovided } from '../../../../test/integrations/use-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { entryPath, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const texts = async (scope: Page, selector: string): Promise<string[]> => (await scope.locator(selector).allTextContents()).map((text) => text.trim())

it('reads the page of the Bitcoin node the browser ships as an installed node\'s: its rating is the Web3 Score\'s, not rated until it judges it', async () => {
  const { app, chrome } = await launchShell()
  try {
    // The Bitcoin node it adds is switched off, so no node answers the Bitcoin codes.
    await leaveBitcoinUnprovided(app)
    const page = await openIntegrations(app, chrome, entryPath(`${NODES_ORIGIN}#${BITCOIN_DECLARATION_ID}`))
    await page.waitForSelector('#section-updates')
    expect(await page.locator('h2.type-title').textContent()).toBe('mempool.space (Bitcoin)')
    expect(await page.locator('#section-provides .connection').textContent()).toBe('Integration not rated')
    // An added row like any other: the person may remove it.
    expect(await texts(page, '.entry-actions .btn')).toEqual(['Remove'])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
