// The Available networks popup in the running shell: the IPFS node's card is its row's, and its switch moves the rows of the load order Integrations uses that read through the
// node (the node row Off, and every other row, the gateways' among them, as it was), and Settings and Integrations show them where the popup left them.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-networks-popup-ipfs-switch.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ID as IPFS_CARD, NODE_ROW_ID as IPFS_NODE } from '../integration/tests/ipfs-rows.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { loadRowMode, savedLoadOrder } from '../../../../test/support/load-order-support.js'
import { cardOf, openPopup } from '../../../../test/support/networks-popup-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('moves the IPFS switch by the rows of the load order Integrations uses, and Settings and Integrations show it moved', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    /** The mode the saved load order gives a row: its id, a colon and the mode. */
    const savedMode = async (id: string): Promise<string | undefined> => (await savedLoadOrder(app) ?? '').split(' ').find((word) => word.startsWith(`${id}:`))?.slice(id.length + 1)
    const popup = await openPopup(app, chrome)
    expect((await cardOf(popup, IPFS_CARD))?.on).toBe(true)
    // The gateways row reads the network alone, so whatever mode it has now is the one it keeps.
    expect(await waitFor(async () => await savedMode(IPFS_GATEWAYS) !== undefined)).toBe(true)
    const gatewaysBefore = await savedMode(IPFS_GATEWAYS) as string

    await popup.locator(`.card[data-id="${IPFS_CARD}"] .switch`).click()
    expect(await waitFor(async () => (await cardOf(popup, IPFS_CARD))?.on === false)).toBe(true)
    expect(await cardOf(popup, IPFS_CARD)).toMatchObject({ status: 'Off', note: expect.stringContaining('that read through it are Off') as string })
    // The switch moves the rows that read through the node: the node row Off, and the gateways row, which reads the network alone, as it was.
    expect(await waitFor(async () => await savedMode(IPFS_NODE) === 'off' && await savedMode(IPFS_GATEWAYS) === gatewaysBefore)).toBe(true)

    // Settings and Integrations are the other doors to the same switch: they show it where the popup left it.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
    const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
    await settings.waitForSelector('#row-web3-load-order')
    expect(await settings.locator('#row-web3-load-order .value').textContent()).not.toContain("Orivon's IPFS node")
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/integrations/loading') })
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings/integrations') && !w.isClosed()))).toBe(true)
    const loading = app.windows().find((w) => w.url().startsWith('orivon://settings/integrations') && !w.isClosed()) as Page
    await loading.waitForSelector('.load-order .lo-row')
    expect(await loadRowMode(loading, IPFS_NODE)).toBe('off')
    expect(await loadRowMode(loading, IPFS_GATEWAYS)).toBe(gatewaysBefore)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
