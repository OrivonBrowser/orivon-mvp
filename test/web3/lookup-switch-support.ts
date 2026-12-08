// What the specs that turn the IPFS package's lookup-service switch share: a profile that starts with it off, and the press of the switch on the package's page, which the browser holds as it is
// pressed and tells the node's page and the reader's.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { PACKAGE_PREFERENCES_DIR } from '../../src/main/launch/package-preferences.js'
import { IPFS_APP_ID } from '../../src/packages/ipfs/node/declaration.js'
import { NODE_SETTINGS_FILE } from '../../src/packages/ipfs/node-settings-file.js'
import { openPackagePage } from '../support/package-gui-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

/** Writes the package's settings file of a profile that has not started yet with the switch off, for a `seedProfile`: every other setting reads as its default. */
export function seedLookupSwitchOff (userDataDir: string): void {
  const folder = join(userDataDir, PACKAGE_PREFERENCES_DIR)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, NODE_SETTINGS_FILE), JSON.stringify({ version: 1, values: { lookupService: false } }))
}

type Bridge = { orivonInternal: { request: (domain: string, command: unknown) => Promise<{ view?: { lookupService?: boolean } }> } }

/** Presses the lookup-service switch on the package's page to `on`, and waits until the browser holds that value. */
export async function setLookupSwitch (running: ElectronApplication, chrome: Page, on: boolean): Promise<void> {
  const page = await openPackagePage(running, chrome, IPFS_APP_ID)
  const control = page.locator('#node-lookup-switch')
  await control.waitFor({ state: 'attached', timeout: 30_000 })
  if ((await control.isChecked()) !== on) await control.evaluate((input) => { (input as HTMLInputElement).click() })
  const held = async (): Promise<boolean | undefined> => (await page.evaluate(async () => await (window as unknown as Bridge).orivonInternal.request('nodeSettings', { type: 'view' }))).view?.lookupService
  expect(await waitFor(async () => await held() === on, 20_000)).toBe(true)
}
