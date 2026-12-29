// The page of the THORChain node the browser comes with, in the running shell: read as an installed node's, rated as one is, and
// an added row like any other, so the person may remove it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/thorchain/e2e/e2e-integrations-detail-thornode.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { THORNODE_ROW_ID } from '../integration/declaration.js'
import { leaveBitcoinUnprovided } from '../../../../test/integrations/use-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { entryPath, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const texts = async (scope: Page, selector: string): Promise<string[]> => (await scope.locator(selector).allTextContents()).map((text) => text.trim())

it('reads the page of the THORChain node the browser comes with as an installed node\'s, rated as one is, and removable', async () => {
  const { app, chrome } = await launchShell()
  try {
    // The Bitcoin node the browser adds is switched off, so no node answers the Bitcoin codes.
    await leaveBitcoinUnprovided(app)
    const page = await openIntegrations(app, chrome, entryPath(THORNODE_ROW_ID))
    await page.waitForSelector('#section-updates')
    expect(await page.locator('h2.type-title').textContent()).toBe('THORNode (Nine Realms, Liquify)')
    expect(await page.locator('#section-provides .connection').textContent()).toBe('Integration not rated')
    // An added row like any other: the person may remove it.
    expect(await texts(page, '.entry-actions .btn')).toEqual(['Remove'])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
