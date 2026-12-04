// An Account that holds the USB grant, in its hidden host and in its panel. The host lists the devices the person approved and no others;
// the panel's requestDevice() is the question the sheet draws as a strip above it (Connect, Cancel), and Connect is the approval; a tab of
// the Account's own site never sees the approval; the approval follows the device through a re-enumeration that changes its product id; and
// switching the grant off ends the connection the host held open and forgets the devices. A virtual USB device stands in for the Nano X.
// The spec skips, with the reason on the console, where Docker or /dev/uhid is missing; ORIVON_REQUIRE_VIRTUAL_HID=1 (CI) turns that into a failure.
// The first test unplugs a device and plugs another in while the app runs, so it needs the kernel's hotplug event, which only the initial
// user namespace gets: it skips the same way, and fails under ORIVON_REQUIRE_VIRTUAL_HID=1, in a process that runs in another (a private
// network namespace). The other two plug before the app starts and run anywhere.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-hid.test.ts
import { afterAll, afterEach, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { confirmResults, finishConfirm } from '../support/confirm-support.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { activeTabInfo, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { holdVirtualHid, releaseVirtualHid, virtualHidAvailable, virtualHidHotplugHeard } from '../support/virtual-hid/index.ts'
import type { VirtualHidDevice } from '../support/virtual-hid/index.ts'
import { seam } from './channel-support.js'
import { HID_PANEL_URL, HID_PRINCIPAL as PRINCIPAL, KEY_NAME as NAME, askFromPanel, connectFromPanel, launchHidSite, openHidPanelSheet, plugKey, requestResult } from './hid-panel-support.js'
import { windowViews } from './panel-support.js'

const availability = await virtualHidAvailable()
if (availability !== true && process.env.ORIVON_REQUIRE_VIRTUAL_HID === '1') throw new Error(`virtual HID is required but unavailable: ${availability}`)
if (availability !== true) console.warn(`[e2e-integration-hid] skipped: ${availability}`)
const test = availability === true ? it : it.skip
const hotplug = availability === true ? virtualHidHotplugHeard() : availability
if (hotplug !== true && process.env.ORIVON_REQUIRE_VIRTUAL_HID === '1') throw new Error(`ORIVON_REQUIRE_VIRTUAL_HID=1 needs a device plugged in while the app runs to be seen, but ${hotplug}`)
if (hotplug !== true && availability === true) console.warn(`[e2e-integration-hid] the re-enumeration test is skipped: ${hotplug}`)
const testWithHotplug = hotplug === true ? test : it.skip
// Chromium lists every device the machine has, so another run's virtual devices would be in this run's strips: hold the machine's lock on them from before the app launches.
if (availability === true) await holdVirtualHid()

const SERIAL = 'SN-NANO'

const devices: VirtualHidDevice[] = []
afterEach(async () => {
  for (const device of devices.splice(0)) await device.stop().catch(() => {})
})
afterAll(async () => {
  try { expect(await assertNoElectronSurvivors()).toEqual([]) } finally { await releaseVirtualHid() }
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

testWithHotplug('an Account holding the USB grant lists approved devices in its host, asks in its panel through the sheet, keeps the approval through a re-enumeration, and loses it with the switch', async () => {
  const first = await plug(0x0001)
  const run = await launchHidSite()
  const { app } = run
  try {
    await stubNativeDialogs(app)
    // Before anything is approved the host is given no device, and cannot ask for one: it has no panel and no gesture.
    await startHost(app)
    expect(await hostListing(app)).toEqual([])
    expect(await hostCall<string>(app, 'hostRequest')).toMatch(/^ERR:/)

    const { sheet, panel } = await openHidPanelSheet(app)

    // Cancel gives nothing: the panel is handed no device and the host still lists nothing.
    expect(await askFromPanel(sheet, panel)).toBe(`Fixture USB Key wants to connect to a USB device: ${NAME}`)
    // Five rows in the strip (the page draws them when several devices match) stay inside the 72px cap and scroll.
    const rows = await sheet.evaluate(() => {
      const strip = document.querySelector('.cs-strip')
      const list = document.createElement('ul')
      list.className = 'cs-strip-rows'
      for (let i = 0; i < 5; i++) {
        const item = document.createElement('li')
        item.textContent = `Fixture device ${String(i)}`
        item.style.height = '24px'
        list.append(item)
      }
      strip?.querySelector('.cs-strip-line')?.after(list)
      const box = list.getBoundingClientRect()
      const measured = { height: box.height, scroll: list.scrollHeight, client: list.clientHeight }
      list.remove()
      return measured
    })
    expect(rows.height).toBeLessThanOrEqual(72)
    expect(rows.scroll).toBeGreaterThan(rows.client)
    await sheet.locator('.cs-strip-cancel').click({ timeout: 10_000 })
    expect(await requestResult(panel)).toBe('devices:')
    await sheet.waitForSelector('.cs-strip', { state: 'detached' })
    expect(await hostListing(app)).toEqual([])

    // Connect is the approval: the panel is given the device and the host lists it and can use it.
    await connectFromPanel(sheet, panel)
    expect(await hostListing(app)).toEqual([{ vendorId: 0x1209, productId: 0x0001, productName: NAME }])
    expect(await hostCall<string>(app, 'hostOpen')).toBe('open')
    expect(await hostCall<string>(app, 'hostSend')).toBe('sent')
    await hostCall(app, 'hostClose')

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
    await seam(app, 'setGrant', PRINCIPAL, 'capability:devices.hid', false)
    expect(await waitFor(async () => closes(second) > closedBefore, 30_000), second.logs()).toBe(true)
    expect(await waitFor(async () => !(await seam<string[]>(app, 'live')).includes(PRINCIPAL), 30_000)).toBe(true)
    expect((await windowViews(app, HID_PANEL_URL)).panel).toBeNull()
    await startHost(app)
    expect(await hostListing(app)).toEqual([])
    await seam(app, 'setGrant', PRINCIPAL, 'capability:devices.hid', true)
    await seam(app, 'end', PRINCIPAL)
    await startHost(app)
    expect(await hostListing(app)).toEqual([])

    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)

test('a tab of the Account\'s own site is given none of the devices the Account was approved for', async () => {
  devices.push(await plugKey(0x0001, SERIAL))
  const run = await launchHidSite()
  const { app, chrome } = run
  try {
    await stubNativeDialogs(app)
    await startHost(app)
    const { sheet, panel, n } = await openHidPanelSheet(app)
    await connectFromPanel(sheet, panel)
    expect(await hostListing(app)).toHaveLength(1)
    expect(await confirmResults(app)).toEqual([])
    await finishConfirm(app, n)
    expect(await waitFor(async () => (await windowViews(app, HID_PANEL_URL)).panel === null, 30_000)).toBe(true)

    await clickAddressBarRetrying(chrome, HID_PANEL_URL)
    const found = await waitFor(() => findViewShowing(app, chrome, HID_PANEL_URL) !== undefined, 60_000)
    expect(found, JSON.stringify(await activeTabInfo(chrome))).toBe(true)
    const tab = findViewShowing(app, chrome, HID_PANEL_URL) as Page
    await tab.waitForLoadState('load')
    const seen = await tab.evaluate(async () => {
      const hid = (navigator as unknown as { hid?: { getDevices: () => Promise<Array<{ productName: string }>> } }).hid
      if (hid === undefined) return 'no navigator.hid'
      try { return (await hid.getDevices()).map((device) => device.productName) } catch (error) { return `ERR:${(error as Error).name}` }
    })
    expect(seen).not.toContain(NAME)
    expect(await hostListing(app)).toHaveLength(1)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)

test('a device that reports no serial number is neither offered in the strip nor listed by the host, whatever its vendor and model', async () => {
  // Without a serial number an approval would stand for every device of the model, so only the device that has one is a choice.
  devices.push(await plugKey(0x0001, ''))
  devices.push(await plugKey(0x0002, SERIAL))
  const run = await launchHidSite()
  const { app } = run
  try {
    await stubNativeDialogs(app)
    await startHost(app)
    const { sheet, panel } = await openHidPanelSheet(app)
    expect(await askFromPanel(sheet, panel)).toBe(`Fixture USB Key wants to connect to a USB device: ${NAME}`)
    await sheet.locator('.cs-strip-connect').click({ timeout: 10_000 })
    expect(await requestResult(panel)).toBe(`devices:${NAME}`)
    const listed = await hostListing(app)
    expect(listed).toEqual([{ vendorId: 0x1209, productId: 0x0002, productName: NAME }])
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)
