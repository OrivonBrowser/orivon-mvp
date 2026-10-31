// An Account that holds the USB grant, in its hidden host and in its panel. The host lists the devices the person approved and no others;
// the panel's requestDevice() is the question the sheet draws as a strip above it (Connect, Cancel), and Connect is the approval; a tab of
// the Account's own site never sees the approval; the approval follows the device through a re-enumeration that changes its product id; and
// switching the grant off ends the connection the host held open and forgets the devices. A virtual USB device stands in for the Nano X.
// The spec skips, with the reason on the console, where Docker or /dev/uhid is missing; ORIVON_REQUIRE_VIRTUAL_HID=1 (CI) turns that into a failure.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-hid.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { confirmResults } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { virtualHidAvailable } from '../support/virtual-hid/index.ts'
import type { VirtualHidDevice } from '../support/virtual-hid/index.ts'
import { seam } from './channel-support.js'
import { HID_PANEL_URL, HID_PRINCIPAL as PRINCIPAL, KEY_NAME as NAME, askFromPanel, launchHidSite, openHidPanelSheet, plugKey, requestResult } from './hid-panel-support.js'
import { windowViews } from './panel-support.js'

const availability = await virtualHidAvailable()
if (availability !== true && process.env.ORIVON_REQUIRE_VIRTUAL_HID === '1') throw new Error(`virtual HID is required but unavailable: ${availability}`)
if (availability !== true) console.warn(`[e2e-integration-hid] skipped: ${availability}`)
const test = availability === true ? it : it.skip

const SERIAL = 'SN-NANO'

const devices: VirtualHidDevice[] = []
afterAll(async () => {
  for (const device of devices.splice(0)) await device.stop().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function plug (productId: number): Promise<VirtualHidDevice> {
  const device = await plugKey(productId, SERIAL)
  devices.push(device)
  return device
}

interface Listed { readonly vendorId: number, readonly productId: number, readonly productName: string }
const hostCall = async <T>(app: ElectronApplication, name: string): Promise<T> => await seam<T>(app, 'call', PRINCIPAL, name)
const hostListing = async (app: ElectronApplication): Promise<Listed[] | string> => await hostCall<Listed[] | string>(app, 'hostDevices')
const closes = (device: VirtualHidDevice): number => (device.logs().match(/\] close$/gm) ?? []).length

async function startHost (app: ElectronApplication): Promise<void> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', PRINCIPAL)
  expect(started, JSON.stringify(started)).toMatchObject({ ok: true })
}

test('an Account holding the USB grant lists approved devices in its host, asks in its panel through the sheet, keeps the approval through a re-enumeration, and loses it with the switch', async () => {
  const first = await plug(0x0001)
  const run = await launchHidSite()
  const { app, chrome } = run
  try {
    await stubNativeDialogs(app)
    const tab = await visit(app, chrome, HID_PANEL_URL)

    // Before anything is approved the host is given no device, and cannot ask for one: it has no panel and no gesture.
    await startHost(app)
    expect(await hostListing(app)).toEqual([])
    expect(await hostCall<string>(app, 'hostRequest')).toMatch(/^ERR:/)

    const { sheet, panel } = await openHidPanelSheet(app)

    // Cancel gives nothing: the panel is refused and the host still lists nothing.
    expect(await askFromPanel(sheet, panel)).toBe(`Fixture USB Key wants to connect to a USB device: ${NAME}`)
    await sheet.locator('.cs-strip-cancel').click({ timeout: 10_000 })
    expect(await requestResult(panel)).toMatch(/^ERR:/)
    await sheet.waitForSelector('.cs-strip', { state: 'detached' })
    expect(await hostListing(app)).toEqual([])

    // Connect is the approval: the panel is given the device and the host lists it and can use it.
    await askFromPanel(sheet, panel)
    await sheet.locator('.cs-strip-connect').click({ timeout: 10_000 })
    expect(await requestResult(panel)).toBe(`devices:${NAME}`)
    expect(await hostListing(app)).toEqual([{ vendorId: 0x1209, productId: 0x0001, productName: NAME }])
    expect(await hostCall<string>(app, 'hostOpen')).toBe('open')
    expect(await hostCall<string>(app, 'hostSend')).toBe('sent')
    await hostCall(app, 'hostClose')

    // The Account's own site, in a tab, is given nothing: an approval is filed under the integration, not under its origin.
    const seen = await tab.evaluate(async () => {
      try { return (await (navigator as unknown as { hid: { getDevices: () => Promise<Array<{ productName: string }>> } }).hid.getDevices()).map((device) => device.productName) } catch (error) { return `ERR:${(error as Error).name}` }
    })
    expect(seen).toEqual([])
    expect(await confirmResults(app)).toEqual([])

    // The device re-enumerates with another product id and the same serial number: still approved, with no new question.
    await first.stop()
    const second = await plug(0x0002)
    expect(await waitFor(async () => {
      const listed = await hostListing(app)
      return Array.isArray(listed) && listed.length === 1 && listed[0]?.productId === 0x0002
    }, 30_000)).toBe(true)
    expect(await hostCall<string>(app, 'hostOpen')).toBe('open')
    expect(await hostCall<string>(app, 'hostSend')).toBe('sent')

    // The switch goes off: the host that held the device open is ended and the device is closed, nothing is listed, and the approval is gone.
    const closedBefore = closes(second)
    await seam(app, 'setGrant', PRINCIPAL, 'hid', false)
    expect(await waitFor(async () => closes(second) > closedBefore, 30_000), second.logs()).toBe(true)
    expect(await waitFor(async () => !(await seam<string[]>(app, 'live')).includes(PRINCIPAL), 30_000)).toBe(true)
    expect((await windowViews(app, HID_PANEL_URL)).panel).toBeNull()
    await startHost(app)
    expect(await hostListing(app)).toEqual([])
    await seam(app, 'setGrant', PRINCIPAL, 'hid', true)
    await seam(app, 'end', PRINCIPAL)
    await startHost(app)
    expect(await hostListing(app)).toEqual([])

    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)
