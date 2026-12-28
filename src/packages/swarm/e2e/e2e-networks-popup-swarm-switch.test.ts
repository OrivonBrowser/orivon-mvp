// The Available networks popup in the running shell: the Swarm switch moves the row the Swarm package declares, kept in the registry's
// file, and writes no setting of its own; Settings holds no switch for it, Integrations shows the row where the popup left it, and moving
// it back from the popup is as good as from Integrations.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-networks-popup-swarm-switch.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { SWARM_ROW, loadRowMode } from '../../../../test/support/load-order-support.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { SWARM_NODE_ID } from '../integration/declaration.js'
import { SWARM_PACKET } from '../listing.js'
import { cardOf, openPopup, popupOf, settingsFile } from '../../../../test/support/networks-popup-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The Swarm node's card in the popup: its row's id. */
const SWARM_CARD = `${originOf(SWARM_PACKET)}#${SWARM_NODE_ID}`

/** The state the profile's file holds for the row the Swarm package declares: the one the Swarm card's switch moves. */
async function savedSwarmRow (app: ElectronApplication): Promise<string | undefined> {
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  return readInstalledEntries(userData).find((entry) => entry.id === SWARM_ROW)?.state
}

it('moves the Swarm switch by the row of the Swarm package, and Settings and Integrations show it moved', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    const popup = await openPopup(app, chrome)

    await popup.locator(`.card[data-id="${SWARM_CARD}"] .switch`).click()
    expect(await waitFor(async () => (await cardOf(popup, SWARM_CARD))?.on === false)).toBe(true)
    // The switch moves the Swarm package's row of the load order, kept in the registry's file, and writes no setting of its own.
    expect(await waitFor(async () => await savedSwarmRow(app) === 'off')).toBe(true)
    expect((await settingsFile(app))['web3.swarmNode']).toBeUndefined()

    // Settings and Integrations are the other doors to the same switch: they show it where the popup left it.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
    const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
    await settings.waitForSelector('#row-web3-load-order')
    // The Swarm switch is the package's row now, which Integrations shows below: Settings holds no switch for it.
    expect(await settings.locator('#row-web3-swarm-enabled').count()).toBe(0)
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/integrations/loading') })
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings/integrations') && !w.isClosed()))).toBe(true)
    const loading = app.windows().find((w) => w.url().startsWith('orivon://settings/integrations') && !w.isClosed()) as Page
    await loading.waitForSelector('.load-order .lo-row')
    expect(await loadRowMode(loading, SWARM_ROW)).toBe('off')

    // Moving it back from the popup is as good as from Settings.
    await chrome.evaluate(() => { document.querySelectorAll<HTMLElement>('.tab')[0]?.click() })
    await chrome.locator('#networks-btn').click()
    const again = await waitFor(() => popupOf(app) !== undefined)
    expect(again).toBe(true)
    const reopened = popupOf(app) as Page
    await reopened.waitForSelector('.card')
    await reopened.locator(`.card[data-id="${SWARM_CARD}"] .switch`).click()
    expect(await waitFor(async () => (await cardOf(reopened, SWARM_CARD))?.on === true)).toBe(true)
    // Back On, the row is On in the registry's file again, and still no setting of its own is kept.
    expect(await waitFor(async () => await savedSwarmRow(app) === 'on')).toBe(true)
    expect((await settingsFile(app))['web3.swarmNode']).toBeUndefined()
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
