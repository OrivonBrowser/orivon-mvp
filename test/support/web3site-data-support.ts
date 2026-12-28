// What a spec of a Web3site's data actions shares (Settings > Web3sites, the panel's actions bar): closing the site's
// tab so nothing holds it, the buttons of the panel, the stubbed file manager, and what the main process holds of a
// site's workers.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { expect } from 'vitest'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { runCommand } from './auth-support.js'
import { visit } from './qa-helpers.js'
import { activeTabInfo, delay, tabIds, waitFor } from './smoke-helpers.mjs'

type Chrome = Parameters<typeof tabIds>[0]

export const activeTabId = async (chrome: Chrome): Promise<string> => (await activeTabInfo(chrome)).activeId as string

/** Opens `url` in a new tab and returns the page and the tab's id, so that tab can be closed later whichever tab is in front. */
export async function visitInNewTab (app: ElectronApplication, chrome: Chrome, url: string): Promise<{ view: Page, tabId: string }> {
  await runCommand(chrome as Page, 'tab.new')
  const view = await visit(app, chrome as Page, url)
  const tabId = await activeTabId(chrome)
  return { view, tabId }
}

/** Closes the tab `tabId` and waits until no page of `origin` is left to hold the site. */
export async function closeSiteTab (app: ElectronApplication, chrome: Chrome, tabId: string, origin: string): Promise<void> {
  const before = (await tabIds(chrome)).length
  await (chrome as Page).evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, tabId)
  const closed = await waitFor(async () => (await tabIds(chrome)).length === before - 1 && await app.evaluate(({ webContents }, prefix: string) => !webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix)), origin), 15_000)
  expect(closed).toBe(true)
  await delay(500)
}

export const userDataOf = async (app: ElectronApplication): Promise<string> => await app.evaluate(({ app: electron }) => electron.getPath('userData'))

/** The two folders a site's data lives in, and whether each is on disk. */
export function siteFolders (userData: string, origin: string): { appData: boolean, apps: boolean, files: boolean } {
  const hash = originHash(origin)
  return { appData: existsSync(join(userData, 'app-data', hash)), apps: existsSync(join(userData, 'apps', hash)), files: existsSync(join(userData, 'app-data', hash, 'files')) }
}

/** The panel's buttons, in the row of one site. */
export const folderButton = (row: Locator): Locator => row.locator('.w3s-actions [data-action="open-folder"]')
export const exportButton = (row: Locator): Locator => row.locator('.w3s-actions [data-action="export"]')
export const importButton = (row: Locator): Locator => row.locator('.w3s-actions [data-action="import"]')
export const deleteButton = (row: Locator): Locator => row.locator('.w3s-actions .btn.danger')

/** The rows of an armed Delete, one for each integration or extension the site added: the box of the one whose name is `name`, and every row as it reads. */
export const removeChoice = (row: Locator, name: string): Locator => row.locator('#w3s-remove-choices li', { hasText: name }).locator('input[type="checkbox"]')
export const removeChoices = async (row: Locator): Promise<string[]> =>
  await row.locator('#w3s-remove-choices li').evaluateAll((rows) => rows.map((each) => `${each.textContent?.trim() ?? ''}|${(each.querySelector('input') as HTMLInputElement | null)?.checked === true ? 'ticked' : 'unticked'}`))

/** Replaces the system file manager with a recorder: nothing may open on the screen. */
export async function stubOpenPath (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const calls: string[] = []
    ;(globalThis as unknown as { __openedPaths: string[] }).__openedPaths = calls
    shell.openPath = (async (path: string) => { calls.push(path); return '' }) as typeof shell.openPath
  })
}

export const openedPaths = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(() => [...((globalThis as unknown as { __openedPaths?: string[] }).__openedPaths ?? [])])

/** The scopes of the service workers running in the shared default session now. */
export const runningWorkerScopes = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(({ session }) => Object.values(session.defaultSession.serviceWorkers.getAllRunning()).map((worker) => worker.scope))
