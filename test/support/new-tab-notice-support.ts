// What a spec uses to put Orivon's new tab in the state where its dashboard notice bar and its "Update Orivon" button both show:
// a profile whose chosen dashboard cannot load (the record names files that are not on disk), a release on offer, and the page of the
// tab in front drawn with both.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { replaceActive } from '../../src/integrations/registry-edit.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { runCommand } from './auth-support.js'
import { ALL_BUILT_INS, SITE, installedRow, seedGrant, seedInstalled } from './integrations-page-support.js'
import { answerQuestion, questionGone, stubNativeDialogs } from './question-support.js'
import { ABSENCE_SETTLE_MS, waitFor } from './smoke-helpers.mjs'

/** The release the update check is pointed at, newer than any running version. */
export const OFFERED_RELEASE = 'v99.0.0'

const HOME: Integration = { type: 'dashboard', id: 'home', name: 'Harbour board', entry: 'home.html' }
const KEY = 'dashboard'

/** A profile whose chosen dashboard is installed, accepted and chosen, with a record that names files that are not on disk. */
export function seedFailedDashboard (dir: string): void {
  seedInstalled(dir, [installedRow(HOME, KEY)], [], ALL_BUILT_INS)
  seedGrant(dir, HOME, { bundleHash: 'ab'.repeat(32) })
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  expect(service.change((entries) => replaceActive(entries, { id: `${SITE}#${HOME.id}`, key: KEY })).ok).toBe(true)
}

/** The new-tab pages that are open. */
const dashboards = (app: ElectronApplication): Page[] => app.windows().filter((window) => window.url().includes('/newtab/') && !window.isClosed())

/** The page of the tab in front, when it shows the notice bar: a page of a tab behind has it too, and is not painted. */
export async function frontNoticePage (app: ElectronApplication): Promise<Page | undefined> {
  for (const page of dashboards(app)) {
    const shown = await page.evaluate(() => document.visibilityState === 'visible' && document.getElementById('dashboard-notice')?.hidden === false).catch(() => false)
    if (shown) return page
  }
  return undefined
}

/**
 * Opens a new tab on a profile from `seedFailedDashboard`, leaves it as the only tab (two new-tab pages share one address, and a
 * window capture pairs a page with a view by address), and returns its page once the notice bar and the update button both show.
 * Launch with `env: { ORIVON_TEST_UPDATE_RELEASE: OFFERED_RELEASE }`.
 */
export async function showNoticeAndUpdate (app: ElectronApplication, chrome: Page): Promise<Page> {
  await runCommand(chrome, 'tab.new')
  expect(await waitFor(async () => await frontNoticePage(app) !== undefined, 30_000)).toBe(true)
  const tabs = chrome.getByRole('tab')
  await runCommand(chrome, 'tab.previous')
  expect(await waitFor(async () => await tabs.first().getAttribute('aria-selected') === 'true', 10_000)).toBe(true)
  await runCommand(chrome, 'tab.close')
  expect(await waitFor(async () => await tabs.count() === 1, 10_000)).toBe(true)
  expect(await waitFor(async () => await frontNoticePage(app) !== undefined, 30_000)).toBe(true)
  const page = await frontNoticePage(app) as Page
  await page.waitForSelector('html[data-settled="1"]')
  await stubNativeDialogs(app)
  await app.evaluate(async () => { await (globalThis as unknown as { __orivonDevUpdateCheckNow?: () => Promise<void> }).__orivonDevUpdateCheckNow?.() })
  await page.waitForSelector('#update-pill:not([hidden])')
  // A window the system gives the keyboard is asked at once, one it does not is not: absence cannot be polled for, so settle once,
  // and answer a question that came before the page is read.
  if (await waitFor(async () => !(await questionGone(app)), ABSENCE_SETTLE_MS * 2)) {
    await answerQuestion(app, 'Not now')
    expect(await waitFor(async () => await questionGone(app))).toBe(true)
  }
  return page
}
