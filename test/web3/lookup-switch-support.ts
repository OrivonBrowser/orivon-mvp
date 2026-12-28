// What the specs that turn the IPFS package's lookup-service switch share: a profile that starts with it off (the file an earlier version kept, which the node's page takes once), and the press of the
// switch on the package's own page, which carries it to the node's page.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { PACKAGE_PREFERENCES_DIR } from '../../src/main/launch/package-preferences.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../../src/packages/ipfs/gui/paths.js'
import { IPFS_PACKET } from '../../src/packages/ipfs/listing.js'
import { IPFS_APP_ID } from '../../src/packages/ipfs/node/declaration.js'
import { NODE_SETTINGS_FILE } from '../../src/packages/ipfs/node-settings-file.js'
import { drawnPage, openPackagePage } from '../support/package-gui-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

/** Writes the package's settings file of a profile that has not started yet with the switch off, for a `seedProfile`: every other setting reads as its default. */
export function seedLookupSwitchOff (userDataDir: string): void {
  const folder = join(userDataDir, PACKAGE_PREFERENCES_DIR)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, NODE_SETTINGS_FILE), JSON.stringify({ version: 1, values: { lookupService: false } }))
}

/** The package's own page, drawn over the package page's body: where the switch is. */
const GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`

/** Presses the lookup-service switch on the package's own page to `on`, and waits until the node's page holds that value: the page asks the node afresh when it is drawn again, so a reload shows what the node kept. */
export async function setLookupSwitch (running: ElectronApplication, chrome: Page, on: boolean): Promise<void> {
  await openPackagePage(running, chrome, IPFS_APP_ID)
  expect(await waitFor(() => drawnPage(running, GUI_URL) !== undefined, 60_000)).toBe(true)
  const drawn = drawnPage(running, GUI_URL)
  if (drawn === undefined) throw new Error('the package\'s own page is not drawn')
  const control = drawn.locator('#node-lookup-switch')
  await control.waitFor({ state: 'attached', timeout: 30_000 })
  expect(await waitFor(async () => !(await control.isDisabled()), 20_000)).toBe(true)
  if ((await control.isChecked()) !== on) await control.evaluate((input) => { (input as HTMLInputElement).click() })
  const held = async (): Promise<boolean> => {
    await drawn.reload()
    const again = drawn.locator('#node-lookup-switch')
    await waitFor(async () => !(await again.isDisabled()), 20_000)
    return await again.isChecked()
  }
  expect(await waitFor(async () => await held() === on, 20_000)).toBe(true)
}
