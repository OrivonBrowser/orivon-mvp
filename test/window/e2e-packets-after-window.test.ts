// The first window never waits for the packages the build carries; web pages do. The test seam holds the packets' first pass back for a while after the window is shown
// (ORIVON_TEST_PACKETS_HOLD_MS): the window is up with its new tab, Settings opens, no package's row is in the registry yet and `.eth` reads "Being added now", and an address typed then
// is not asked of its server until the pass has added the rows and web pages may load.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/window/e2e-packets-after-window.test.ts
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { html, launchShell, launchWindowOnly, startServer } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, evaluateRetrying, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { siteRows } from '../integrations/preinstalled-support.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'

const TEST_TIMEOUT_MS = 180_000
/** Long enough to read the whole gap, and leaves the pass half of the 20 s web pages wait for it at most. */
const HOLD_MS = 10_000
const electronBinary = createRequire(import.meta.url)('electron') as string
/** A link whose scheme, `ipns`, only a package the build carries claims: unreadable until the pass has added it. */
const link = (name: string): string => `orivon:open?u=ipns://${name}`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const gateOpen = async (app: ElectronApplication): Promise<boolean> => await app.evaluate(async () => {
  const webReady = globalThis.__orivonDevStartup?.webReady
  return webReady === undefined ? true : await Promise.race([webReady.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false) }, 0) })])
})
const titles = async (chrome: Page): Promise<string[]> => await evaluateRetrying(chrome, () =>
  Array.from(document.querySelectorAll<HTMLElement>('.tab .title')).map((el) => el.textContent ?? ''))
/** Starts Orivon on the profile `dir` as a click on a link does: the running one takes the request and this one exits. */
async function secondStart (args: string[], dir: string): Promise<number | null> {
  const env = { ...process.env }
  delete env['ELECTRON_RUN_AS_NODE']
  const child = spawn(electronBinary, ['.', `--user-data-dir=${dir}`, '--no-sandbox', ...args], { env, stdio: 'ignore' })
  return await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL') }, 30_000)
    child.once('exit', (code) => { clearTimeout(timer); resolve(code) })
  })
}
const addresses = async (chrome: Page): Promise<string> => String((await activeTabInfo(chrome)).address ?? '')
const rowsOfPackages = (userData: string): number => PREINSTALLED_PACKETS.reduce((total, packet) => total + siteRows(userData, originOf(packet)).length, 0)

it('shows the window and opens Settings before any package is added, and loads a typed address once they are', async () => {
  const requests: string[] = []
  const server = await startServer((request, response) => {
    if (request.url !== '/favicon.ico') requests.push(request.url ?? '/')
    html(response, '<!doctype html><meta charset="utf-8"><title>page typed</title><p>typed</p>')
  })
  const typed = `${server.origin}/typed`
  const { app, chrome } = await launchShell({ env: { ORIVON_TEST_PACKETS_HOLD_MS: String(HOLD_MS) }, webReady: false })
  try {
    const userData = profileDirOf(app) as string
    expect(await gateOpen(app)).toBe(false)
    expect(await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((window) => window.isVisible()))).toEqual([true])
    expect(await waitFor(async () => (await titles(chrome)).join() === 'New Tab')).toBe(true)

    const settings = await openIntegrations(app, chrome, '/type/name-resolution')
    const eth = settings.locator('section.group', { has: settings.locator('h3.group-head', { hasText: 'Names ending .eth' }) })
    expect(await waitFor(async () => (await eth.locator('.row-pending').allTextContents()).some((words) => words.startsWith('Being added now')))).toBe(true)
    expect(rowsOfPackages(userData)).toBe(0)

    await clickAddressBarRetrying(chrome, typed)
    await delay(ABSENCE_SETTLE_MS)
    const askedInGap = [...requests]
    expect(await gateOpen(app), 'the hold ended before the gap was read').toBe(false)
    expect(askedInGap).toEqual([])
    expect(rowsOfPackages(userData)).toBe(0)

    await app.evaluate(async () => { await globalThis.__orivonDevStartup?.webReady })
    expect(rowsOfPackages(userData)).toBeGreaterThan(0)
    expect((await waitForTab(chrome, { address: typed })).ok).toBe(true)
    expect(requests).toEqual(['/typed'])
    expect(mainOutput(app)).toMatch(/\[startup\] web pages waited \d+ ms for the packages this browser carries/)

    const line = (): string | undefined => /^\[orivon\]\[startup\] (\{.*\})$/m.exec(mainOutput(app))?.[1]
    expect(await waitFor(() => line() !== undefined)).toBe(true)
    const { marks } = JSON.parse(line() as string) as { marks: Record<string, number | null> }
    expect(marks['windowShown']).toBeLessThanOrEqual(marks['packetsStart'] as number)
    expect(marks['packetsAdded']).toBeLessThanOrEqual(marks['webContentReady'] as number)
    expect(marks['packetsAdded']).toBeGreaterThanOrEqual((marks['packetsStart'] as number) + HOLD_MS - 1000)
  } finally {
    await closeElectron(app)
    await server.close()
  }
}, TEST_TIMEOUT_MS)

it('opens the link a start was given, and one a second start hands over, once the package that claims its scheme is added', async () => {
  const { app, chrome } = await launchWindowOnly({ args: [link('start.example')], env: { ORIVON_TEST_PACKETS_HOLD_MS: String(HOLD_MS) } })
  try {
    const userData = profileDirOf(app) as string
    expect(await secondStart([link('second.example')], userData)).toBe(0)
    expect(await gateOpen(app), 'the hold ended before both links were handed over').toBe(false)
    expect(rowsOfPackages(userData)).toBe(0)

    await app.evaluate(async () => { await globalThis.__orivonDevStartup?.webReady })
    // The second start's link is answered after the first window is filled, so its tab is the one in front.
    expect(await waitFor(async () => (await addresses(chrome)).includes('second.example')), 'the link of the second start opened no tab').toBe(true)
    expect(await waitFor(async () => (await titles(chrome)).length === 2), 'the link of the first start opened no tab').toBe(true)
    await chrome.locator('.tab').first().click()
    expect(await waitFor(async () => (await addresses(chrome)).includes('start.example')), 'the link of the first start is not in the first tab').toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
