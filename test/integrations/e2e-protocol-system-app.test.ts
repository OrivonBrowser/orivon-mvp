// The control that makes Orivon the computer's app for the links of a scheme a protocol integration serves, in the running shell. The page of an installed
// protocol shows, for each scheme it serves now, who opens that scheme's links on this computer and a button; nothing is registered until the person presses it, and
// a press registers that one scheme only, then reads the system back and says what it holds. The system is the test build's recording host (ORIVON_TEST_DEFAULT_BROWSER),
// so nothing here changes the machine, and the program the system hands a scheme to is given to the test build in place of the machine's own table
// (ORIVON_TEST_SYSTEM_LINK_APPS). Once the system's app is Orivon, a link handed over for the scheme opens in a tab, from a second start's command line as on Linux and
// Windows and as an event as on macOS, and a link of a scheme nothing serves is dropped. The report counts the schemes, and names none.
// Set ORIVON_UI_SHOTS_DIR to also write screenshots of the card in both colour schemes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-system-app.test.ts
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, afterEach, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { entryPath, installedRow, openIntegrations, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { withoutPackets } from '../support/preinstalled-packets.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { readReportPreview } from '../support/report-preview.js'
import { ABSENCE_SETTLE_MS, delay, tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const SHOTS_DIR = process.env['ORIVON_UI_SHOTS_DIR']
const electronBinary = createRequire(import.meta.url)('electron') as string
const SITE = 'https://site.example'
const PROTOCOL: Integration = { type: 'protocol', id: 'fixture', name: 'Fixture protocol', schemes: ['fixproto', 'fixdocs'], entry: 'index.html' } as unknown as Integration
const ID = `${SITE}#fixture`
const HOLDER = 'Telegram Desktop'
const noPackets = withoutPackets()
afterAll(() => { noPackets.dispose() })

interface Seam { isDefault: string[], setDefault: string[], opened: number, registered: boolean }

async function launch (mode: 'can-set' | 'declined', args: string[] = []): Promise<{ app: ElectronApplication, chrome: Page }> {
  return await launchShell({
    args,
    seedProfile: (dir: string) => {
      seedInstalled(dir, [installedRow(PROTOCOL, 'fixproto', SITE), installedRow(PROTOCOL, 'fixdocs', SITE)], [], [])
      seedGrant(dir, PROTOCOL, { grants: [{ id: 'protocol', risk: 5, optional: false, on: true }] }, SITE)
    },
    env: { ...noPackets.env, ORIVON_TEST_DEFAULT_BROWSER: mode, ORIVON_TEST_SYSTEM_LINK_APPS: `fixproto=${HOLDER}` }
  })
}

const seam = async (app: ElectronApplication): Promise<Seam> => await app.evaluate(() => (globalThis as unknown as { __orivonDevDefaultBrowser: Seam }).__orivonDevDefaultBrowser)

/** The card's blocks as the person reads them: the scheme the control names, the words, and whether a button is there. */
async function blocks (page: Page): Promise<Array<{ words: string, button: string | null }>> {
  return await page.locator('#section-system-app .scheme-app-row').evaluateAll((rows) => rows.map((row) => ({
    words: row.querySelector('.scheme-app-words')?.textContent ?? '',
    button: row.querySelector('.scheme-app-press')?.textContent ?? null
  })))
}

const byScheme = (rows: Array<{ words: string, button: string | null }>): Record<string, { words: string, button: string | null }> =>
  Object.fromEntries(rows.map((row) => [(/fix[a-z]+/.exec(row.words) ?? [''])[0], row]))

async function runToExit (args: string[], userData: string): Promise<number | null> {
  const env = { ...process.env }
  delete env['ELECTRON_RUN_AS_NODE']
  const child = spawn(electronBinary, ['.', `--user-data-dir=${userData}`, '--no-sandbox', ...args], { env, stdio: 'ignore' })
  return await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill('SIGKILL') }, 30_000)
    child.once('exit', (code) => { clearTimeout(timer); resolve(code) })
  })
}

/** The card as the person sees it, in both colour schemes, when a directory is given. */
async function shoot (page: Page, name: string): Promise<void> {
  if (SHOTS_DIR === undefined) return
  mkdirSync(SHOTS_DIR, { recursive: true })
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await delay(300)
    await page.locator('#section-system-app').screenshot({ path: join(SHOTS_DIR, `${name}-${scheme}.png`) })
  }
}

let running: ElectronApplication | undefined
afterEach(async () => { if (running !== undefined) await closeElectron(running); running = undefined })

it('offers a press for each scheme a protocol serves, registers nothing until it, registers the one scheme pressed, and opens the links the computer then hands over', async () => {
  const { app, chrome } = await launch('can-set')
  running = app
  const page = await openIntegrations(app, chrome, entryPath(ID))
  await page.waitForSelector('#section-system-app .scheme-app-press')

  // Who opens each scheme's links now, and a button for each; nothing is said to the system but its reading.
  const before = byScheme(await blocks(page))
  expect(before['fixproto']).toEqual({ words: `Your computer opens fixproto: links in ${HOLDER}.`, button: 'Make Orivon the app for fixproto: links' })
  expect(before['fixdocs']).toEqual({ words: 'Your computer does not open fixdocs: links in Orivon.', button: 'Make Orivon the app for fixdocs: links' })
  expect(await page.locator('#section-system-app .scheme-app-before').first().textContent()).toContain('leaves what your computer opens as it is')
  await shoot(page, 'scheme-app-before')
  await delay(ABSENCE_SETTLE_MS)
  expect((await seam(app)).setDefault, 'nothing registers at start, on a read or on a draw').toEqual([])

  // A press registers that scheme once, then the system is read back and the words follow.
  await page.getByRole('button', { name: 'Make Orivon the app for fixproto: links' }).click()
  await page.waitForFunction(() => document.querySelector('#section-system-app')?.textContent?.includes('Links from other apps now open here.') === true)
  expect((await seam(app)).setDefault).toEqual(['fixproto'])
  const after = await blocks(page)
  expect(after.map((block) => block.words).sort()).toEqual(['Links from other apps now open here.', 'Your computer does not open fixdocs: links in Orivon.'])
  await shoot(page, 'scheme-app-after')
  expect(after.filter((block) => block.button !== null).map((block) => block.button)).toEqual(['Make Orivon the app for fixdocs: links'])

  // The report says how many, and names none.
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await report.waitForSelector('#report-what')
  let counted: number | undefined
  expect(await waitFor(async () => {
    const shown = await readReportPreview<{ diagnostics?: { browser?: { systemSchemeApps?: number } } }>(report)
    counted = shown.report?.diagnostics?.browser?.systemSchemeApps
    return counted !== undefined
  })).toBe(true)
  expect(counted).toBe(1)
  expect((await readReportPreview(report)).text).not.toContain(HOLDER)

  // A link of the scheme the computer hands over opens in a tab: from a second start's command line, and as the event macOS sends.
  const tabs = (await tabIds(chrome)).length
  const dir = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
  // Each link opens the address it was handed, in a tab of its own, as the address bar shows it.
  expect(await runToExit(['fixproto://hello/second'], dir)).toBe(0)
  expect(await waitFor(async () => (await tabIds(chrome)).length === tabs + 1)).toBe(true)
  const second = await waitForTab(chrome, { address: 'fixproto://hello/second' })
  expect(second.ok, JSON.stringify(second.info)).toBe(true)
  await app.evaluate(({ app: electron }) => { electron.emit('open-url', { preventDefault: () => {} }, 'fixproto://hello/event') })
  expect(await waitFor(async () => (await tabIds(chrome)).length === tabs + 2)).toBe(true)
  const event = await waitForTab(chrome, { address: 'fixproto://hello/event' })
  expect(event.ok, JSON.stringify(event.info)).toBe(true)

  // A link of a scheme nothing serves is dropped, as it is on any command line.
  expect(await runToExit(['unservedproto://hello/second'], dir)).toBe(0)
  await app.evaluate(({ app: electron }) => { electron.emit('open-url', { preventDefault: () => {} }, 'unservedproto://hello/event') })
  await delay(ABSENCE_SETTLE_MS)
  expect((await tabIds(chrome)).length).toBe(tabs + 2)
  expect(mainOutput(app)).not.toContain('uncaught exception')
}, QA_TEST_TIMEOUT_MS * 3)

it('opens a link of a served scheme that the first start was handed, in a tab at the address it names', async () => {
  const { app, chrome } = await launch('can-set', ['fixproto://hello/first'])
  running = app
  const first = await waitForTab(chrome, { address: 'fixproto://hello/first' }, 60_000)
  expect(first.ok, JSON.stringify(first.info)).toBe(true)
  expect((await seam(app)).setDefault, 'nothing registers because a link arrived').toEqual([])
  expect(mainOutput(app)).not.toContain('uncaught exception')
}, QA_TEST_TIMEOUT_MS)

it('says so when the system did not take it, keeps the press for another try and counts nothing', async () => {
  const { app, chrome } = await launch('declined')
  running = app
  const page = await openIntegrations(app, chrome, entryPath(ID))
  await page.waitForSelector('#section-system-app .scheme-app-press')

  await page.getByRole('button', { name: 'Make Orivon the app for fixproto: links' }).click()
  await page.waitForFunction(() => document.querySelector('#section-system-app')?.textContent?.includes('Your computer did not take it.') === true)
  const after = byScheme(await blocks(page))
  expect(after['fixproto']).toEqual({ words: `Your computer did not take it. Your computer opens fixproto: links in ${HOLDER}.`, button: 'Make Orivon the app for fixproto: links' })
  expect((await seam(app)).setDefault).toEqual(['fixproto'])

  // The report counts none: the system still hands the scheme's links to another program.
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await report.waitForSelector('#report-what')
  let counted: number | undefined
  expect(await waitFor(async () => {
    const shown = await readReportPreview<{ diagnostics?: { browser?: { systemSchemeApps?: number } } }>(report)
    counted = shown.report?.diagnostics?.browser?.systemSchemeApps
    return counted !== undefined
  })).toBe(true)
  expect(counted).toBe(0)
}, QA_TEST_TIMEOUT_MS * 2)
