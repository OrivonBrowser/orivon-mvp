// What the specs of the Ledger Account fixture (test/apps/integrations/ledger-account/) share: the files of the site that offers it, a launch that
// installs it, and the sheet that carries its panel.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { askConfirm, waitConfirm } from '../support/confirm-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { FakeHidDevice, FakeLedger } from './ledger-device-support.js'
import { PANEL_SPEC, launchPanelSite, waitForPageAt, windowViews } from './panel-support.js'
import type { PanelRun } from './panel-support.js'

const FIXTURE = fileURLToPath(new URL('../apps/integrations/ledger-account/', import.meta.url))
export const LEDGER_SITE = 'ledgersite.eth'
export const LEDGER_ORIGIN = `https://${LEDGER_SITE}`
export const LEDGER_PANEL_URL = `${LEDGER_ORIGIN}/panel.html`
export const LEDGER_PRINCIPAL = integrationPrincipal(LEDGER_ORIGIN, 'ledger') ?? ''

/** The bundle a site serves: the manifest at its well-known path and every file of `site/` at the root. */
export function ledgerSiteFiles (): Record<string, string> {
  const site = join(FIXTURE, 'site')
  return {
    ...Object.fromEntries(readdirSync(site).map((name) => [name, readFileSync(join(site, name), 'utf8')])),
    '.well-known/orivon.json': readFileSync(join(FIXTURE, 'orivon.json'), 'utf8')
  }
}

/** Launches the shell on the site, installs the Account and leaves its host stopped. */
export async function launchLedgerSite (options: { readonly scheme?: 'light' | 'dark', readonly env?: Record<string, string> } = {}): Promise<PanelRun> {
  return await launchPanelSite({ ...options, site: { name: LEDGER_SITE, files: ledgerSiteFiles(), appId: 'app.orivon.integrations.ledger' }, ids: ['ledger'] })
}

/** A high-risk confirmation whose body is the Ledger Account's panel, and the panel in it once the sheet has laid it. */
export async function openLedgerSheet (app: ElectronApplication): Promise<{ readonly sheet: Page, readonly panel: Page, readonly n: number }> {
  const n = await askConfirm(app, { ...PANEL_SPEC, body: { kind: 'integration', origin: LEDGER_ORIGIN, path: '/panel.html' } })
  const sheet = await waitConfirm(app, false)
  expect(await waitFor(async () => (await windowViews(app, LEDGER_PANEL_URL)).panel?.visible === true, 30_000)).toBe(true)
  const panel = await waitForPageAt(app, LEDGER_PANEL_URL)
  await panel.waitForLoadState('load')
  return { sheet, panel, n }
}

/**
 * A Nano X in software behind the `navigator.hid` of `panel`: the page asks for a device, is given this one, and each packet it writes goes to
 * the software device, whose answers come back as input reports. The browser's own chooser is not driven here (e2e-integration-hid.test.ts
 * does that against a virtual device); this is the page's side of adding an account.
 */
export async function plugLedgerIn (panel: Page): Promise<FakeLedger> {
  const ledger = new FakeLedger()
  const device = new FakeHidDevice(ledger)
  await device.open()
  await panel.exposeFunction('__ledgerWrite', async (reportId: number, bytes: number[]): Promise<void> => { await device.sendReport(reportId, Uint8Array.from(bytes)) })
  device.addEventListener('inputreport', (event) => {
    const { data } = event as Event & { data: DataView }
    const bytes = Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    void panel.evaluate((report) => { (window as unknown as { __ledgerReport: (bytes: number[]) => void }).__ledgerReport(report) }, bytes).catch(() => {}) // orivon:floating-ok -- the page may be gone
  })
  await panel.evaluate(() => {
    const scope = window as unknown as { __ledgerWrite: (reportId: number, bytes: number[]) => Promise<void>, __ledgerReport?: (bytes: number[]) => void }
    const listening = new EventTarget()
    const hid = new EventTarget()
    const found = Object.assign(listening, {
      vendorId: 0x2c97, productId: 0x4015, productName: 'Nano X', collections: [{ usagePage: 0xffa0, usage: 1 }], opened: false,
      open: async function (this: { opened: boolean }) { this.opened = true },
      close: async function (this: { opened: boolean }) { this.opened = false },
      sendReport: async (reportId: number, data: Uint8Array) => { await scope.__ledgerWrite(reportId, Array.from(data)) }
    })
    scope.__ledgerReport = (bytes) => {
      const report = Object.assign(new Event('inputreport'), { data: new DataView(Uint8Array.from(bytes).buffer) })
      found.dispatchEvent(report)
    }
    Object.defineProperty(navigator, 'hid', { configurable: true, value: Object.assign(hid, { requestDevice: async () => [found], getDevices: async () => [found] }) })
  })
  return ledger
}
