// What the specs of an Account's USB devices share: a site that offers the fixture Account (test/apps/integrations/hid-fixture/), a launch
// that installs it, the sheet that carries its panel, and the panel's button that asks for a device, whose answer is the strip in the sheet.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { hidFixtureSiteFiles } from '../apps/integrations/hid-fixture/site.mjs'
import { askConfirm, waitConfirm } from '../support/confirm-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { startVirtualHidDevice } from '../support/virtual-hid/index.ts'
import type { VirtualHidDevice } from '../support/virtual-hid/index.ts'
import { PANEL_SPEC, launchPanelSite, waitForPageAt, windowViews } from './panel-support.js'
import type { PanelRun } from './panel-support.js'

export const HID_SITE = 'usbsite.eth'
export const HID_ORIGIN = `https://${HID_SITE}`
export const HID_PANEL_URL = `${HID_ORIGIN}/panel.html`
export const HID_PRINCIPAL = integrationPrincipal(HID_ORIGIN, 'usbkey') ?? ''
export const KEY_NAME = 'Test Key'

/** Launches the shell on a site that offers the fixture Account, installs it and leaves its host stopped. */
export async function launchHidSite (options: { readonly scheme?: 'light' | 'dark' } = {}): Promise<PanelRun> {
  return await launchPanelSite({ ...options, site: { name: HID_SITE, files: hidFixtureSiteFiles(), appId: 'app.orivon.integrations.usb' }, ids: ['usbkey'] })
}

/** A virtual USB key with the generic test vendor, the name `KEY_NAME` and `serial`; the caller stops it. */
export async function plugKey (productId: number, serial: string): Promise<VirtualHidDevice> {
  return await startVirtualHidDevice({ vendorId: 0x1209, productId, name: KEY_NAME, serial })
}

/** A high-risk confirmation whose body is the fixture Account's panel, and the panel in it once the sheet has laid it. */
export async function openHidPanelSheet (app: ElectronApplication): Promise<{ readonly sheet: Page, readonly panel: Page, readonly n: number }> {
  const n = await askConfirm(app, { ...PANEL_SPEC, body: { kind: 'integration', origin: HID_ORIGIN, path: '/panel.html' } })
  const sheet = await waitConfirm(app, false)
  expect(await waitFor(async () => (await windowViews(app, HID_PANEL_URL)).panel?.visible === true, 30_000)).toBe(true)
  const panel = await waitForPageAt(app, HID_PANEL_URL)
  await panel.waitForLoadState('load')
  return { sheet, panel, n }
}

/** What the panel's last `requestDevice()` settled to, once it is not pending. */
export async function requestResult (panel: Page): Promise<string> {
  let result = 'pending'
  expect(await waitFor(async () => {
    result = await panel.evaluate(() => String((window as unknown as { __r: { req: string | null } }).__r.req))
    return result !== 'pending' && result !== 'null'
  }, 30_000)).toBe(true)
  return result
}

/** The panel's button asks for a device and the strip appears in the sheet; resolves to its line once the guard lets it be pressed. */
export async function askFromPanel (sheet: Page, panel: Page): Promise<string> {
  await panel.evaluate(() => { (window as unknown as { __r: { req: string | null } }).__r.req = null })
  await panel.click('#req', { noWaitAfter: true, timeout: 15_000 })
  await sheet.waitForSelector('.cs-strip:not(.arming)', { timeout: 30_000 })
  return (await sheet.locator('.cs-strip-line').textContent()) ?? ''
}

/** The panel asks, the strip appears, and Connect is pressed once it may be: the panel is then given the device. */
export async function connectFromPanel (sheet: Page, panel: Page): Promise<void> {
  await askFromPanel(sheet, panel)
  await sheet.locator('.cs-strip-connect').click({ timeout: 10_000 })
  expect(await requestResult(panel)).toBe(`devices:${KEY_NAME}`)
}
