// The features that work on a page work the same on an address served from IPFS and verified: for the IPFS package's `ipfs://` address, in the real shell, the page is remembered in history
// under the address a person sees (`ipfs://<identifier>/`), zoomed and remembered per site (`<identifier>.ipfs.orivon`), opened in developer tools, shown beside another tab in a split, and
// moved to a window of its own without the page being loaded again. The promise is core's, held for every kind of page (`test/tabs/e2e-tab-kinds.test.ts` proves it on a website, a name
// served from content and an app); this spec reads it for the address the IPFS package serves.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipfs-tab-kind.test.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { clickAddressBarRetrying, pressCommand } from '../../../../test/support/e2e-helpers.js'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { evaluateRetrying, findChrome, tabIds, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { launchPhase, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'

let rig: Rig
let siteCid = ''

beforeAll(async () => {
  rig = await startRig({ site: { 'index.html': '<!doctype html><meta charset="utf-8"><title>Kind ipfs</title><body><p>from ipfs</p></body>' } }, {})
  siteCid = rig.gateway.roots['site'] as string
})

afterAll(async () => {
  await rig.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 120_000

const chromePages = (app: ElectronApplication): Page[] => app.windows().filter((w) => w.url().endsWith('/renderer/index.html'))
const userDataOf = async (app: ElectronApplication): Promise<string> => await app.evaluate(({ app: electron }) => electron.getPath('userData'))
const factorAt = async (app: ElectronApplication, part: string): Promise<number | null> =>
  await app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((c) => c.getURL().includes(p))?.getZoomFactor() ?? null, part)
const toolsOpenAt = async (app: ElectronApplication, part: string): Promise<boolean | null> =>
  await app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((c) => c.getURL().includes(p))?.isDevToolsOpened() ?? null, part)
const chip = async (chrome: Page): Promise<string | null> =>
  await evaluateRetrying(chrome, () => { const el = document.querySelector<HTMLElement>('#zoom-chip'); return el === null || el.hidden ? null : el.textContent })
const runCommand = async (chrome: Page, id: string): Promise<void> => {
  await chrome.evaluate((command) => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand(command) }, id)
}

it('works on an address served from IPFS: history, zoom, developer tools, split view and moving to a window', async () => {
  // What is typed to open it, the address a person sees for it and history keeps, a part of the address its page really has, and the origin its zoom is kept under.
  const TYPED = `ipfs://${CID.parse(siteCid).toV0().toString()}`
  const SHOWN = `ipfs://${siteCid}/`
  const LOADED = `${siteCid}.ipfs.orivon`
  const SITE_ORIGIN = `https://${siteCid}.ipfs.orivon`
  const app = await launchPhase(rig, { names: {} })
  try {
    const chrome = findChrome(app)
    const userData = await userDataOf(app)
    await stubNativeDialogs(app)

    await clickAddressBarRetrying(chrome, TYPED)
    expect((await waitForTab(chrome, { address: SHOWN })).ok).toBe(true)
    const part = LOADED

    // History keeps it under the address that is shown.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string) => void } }).orivonShell.openInternal('history') })
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://history')))).toBe(true)
    const history = app.windows().find((w) => w.url().startsWith('orivon://history')) as Page
    await history.waitForSelector('.page')
    expect(await waitFor(async () => (await history.locator('.entry .url').allTextContents()).includes(SHOWN))).toBe(true)
    // Closing the History tab leaves the page in front.
    await runCommand(chrome, 'tab.close')
    expect((await waitForTab(chrome, { address: SHOWN })).ok).toBe(true)

    // Zoom, kept for the site.
    await pressCommand(app, part, 'zoom.in')
    expect(await waitFor(async () => Math.abs((await factorAt(app, part) ?? 0) - 1.1) < 0.001)).toBe(true)
    expect(await waitFor(async () => await chip(chrome) === '110%')).toBe(true)
    expect(await waitFor(() => { try { return (JSON.parse(readFileSync(join(userData, 'zoom.json'), 'utf8')) as { levels: Record<string, number> }).levels[SITE_ORIGIN] === 110 } catch { return false } })).toBe(true)

    // Developer tools open and close.
    await pressCommand(app, part, 'devtools.toggle')
    expect(await waitFor(async () => await toolsOpenAt(app, part) === true)).toBe(true)
    await pressCommand(app, part, 'devtools.toggle')
    expect(await waitFor(async () => await toolsOpenAt(app, part) === false)).toBe(true)
    await pressCommand(app, part, 'devtools.toggle')
    expect(await waitFor(async () => await toolsOpenAt(app, part) === true)).toBe(true)
    await pressCommand(app, part, 'devtools.toggle')
    expect(await waitFor(async () => await toolsOpenAt(app, part) === false)).toBe(true)
    expect(await questionGone(app)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])

    // Split view: shown beside the other tab, each in its pane, and separated again.
    const pageView = async (): Promise<{ url: string, width: number }[]> => await app.evaluate(({ BaseWindow }, p) => {
      const [win] = BaseWindow.getAllWindows()
      return (win?.contentView.children ?? []).flatMap((child) => {
        const contents = (child as unknown as { webContents?: { getURL: () => string } }).webContents
        return contents?.getURL().includes(p) === true ? [{ url: contents.getURL(), width: child.getBounds().width }] : []
      })
    }, part)
    // Another tab to be beside; the page's own tab is the one in front.
    await runCommand(chrome, 'tab.new')
    expect(await waitFor(async () => (await tabIds(chrome)).length === 2)).toBe(true)
    await chrome.locator('.tab').first().click()
    expect((await waitForTab(chrome, { address: SHOWN })).ok).toBe(true)
    const whole = (await pageView())[0]?.width ?? 0
    await runCommand(chrome, 'split.toggle')
    expect(await waitFor(async () => { const now = (await pageView())[0]?.width ?? 0; return now > 0 && now < whole - 200 })).toBe(true)
    await runCommand(chrome, 'split.toggle')
    expect(await waitFor(async () => Math.abs(((await pageView())[0]?.width ?? 0) - whole) <= 1)).toBe(true)

    // Moved to a window of its own: the same page, not loaded again.
    const view = app.windows().find((w) => w.url().includes(part)) as Page
    await view.evaluate(() => { (window as unknown as { __marker: string }).__marker = 'kept' })
    const before = (await tabIds(chrome)).length
    await runCommand(chrome, 'tab.moveToNewWindow')
    expect(await waitFor(() => chromePages(app).length === 2)).toBe(true)
    expect(await waitFor(async () => (await tabIds(chrome)).length === before - 1)).toBe(true)
    expect(await view.evaluate(() => (window as unknown as { __marker?: string }).__marker)).toBe('kept')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
