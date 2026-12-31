// Dragging a finished download out of the browser, from the three places that list downloads: the bubble and its peek, the
// Downloads page and the side panel. The press and the move are real input, so the page's own `dragstart` is what asks; the
// system's drag it leads to is recorded in its place, since a drag held on a virtual display ends only when something takes it.
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { pressCommand } from '../support/e2e-helpers.js'
import { ABSENCE_SETTLE_MS, delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { clickLink, launchDownloads, openInternalPage, removeDir, row, scratchDir, shellCalls, startServer, stubSystem, visitFiles } from './downloads-fixture.js'
import type { DownloadServer } from './downloads-fixture.js'

const TEST_TIMEOUT_MS = 90_000
/** The bubble ignores what is pressed this soon after a peek appears. */
const SETTLE_MS = 650
let server: DownloadServer
let dir = ''

beforeAll(async () => { server = await startServer(); dir = await scratchDir() })
afterAll(async () => {
  await server.close()
  await removeDir(dir)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Dragged { readonly file: string, readonly picture: boolean }

/** Puts a recorder in the place of the system's drag, on every view there is and every one made later. */
async function recordDrags (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electron, webContents }) => {
    const drags: unknown[] = []
    ;(globalThis as unknown as { __drags: unknown[] }).__drags = drags
    const watch = (contents: Electron.WebContents): void => {
      contents.startDrag = (item) => { drags.push({ file: item.file, picture: typeof item.icon !== 'string' && !item.icon.isEmpty() }) }
    }
    webContents.getAllWebContents().forEach(watch)
    electron.on('web-contents-created', (_event, contents) => { watch(contents) })
  })
}

const dragsOf = async (app: ElectronApplication): Promise<Dragged[]> =>
  await app.evaluate(() => [...(globalThis as unknown as { __drags: Dragged[] }).__drags])

/** Presses on `from`, moves well past what a click may slip, and lets go. */
async function drag (page: Page, from: Locator): Promise<void> {
  const box = await from.boundingBox()
  if (box === null) throw new Error('nothing to drag')
  const [x, y] = [box.x + Math.min(box.width / 2, 60), box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 12, y + 4, { steps: 4 })
  await page.mouse.move(x + 40, y + 10, { steps: 4 })
  await page.mouse.up()
}

/** A click on a button whose pointer slips a few pixels before it is let go, still on the button. */
async function slip (page: Page, button: Locator): Promise<void> {
  const box = await button.boundingBox()
  if (box === null) throw new Error('nothing to press')
  const [x, y] = [box.x + box.width / 2 - 5, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 10, y, { steps: 5 })
  await page.mouse.up()
}

async function overlayPage (app: ElectronApplication, name: string, ready: string): Promise<Page> {
  expect(await waitFor(async () => await popoverShown(app, `overlay=${name}&`))).toBe(true)
  const page = app.windows().find((w) => w.url().includes(`overlay=${name}&`)) as Page
  await page.waitForSelector(ready)
  return page
}

it('drags the file from the peek, the bubble, the Downloads page and the side panel', async () => {
  const { app, chrome } = await launchDownloads({ folder: dir })
  try {
    await stubSystem(app)
    await recordDrags(app)
    const saved = { file: join(dir, 'file.bin'), picture: true }
    const count = async (n: number): Promise<void> => { expect(await waitFor(async () => (await dragsOf(app)).length === n)).toBe(true) }
    const files = await visitFiles(app, chrome, server.origin)
    await clickLink(files, '#file')

    const peek = await overlayPage(app, 'downloads-peek', '.dlb-row.is-completed')
    await delay(SETTLE_MS)
    await drag(peek, peek.locator('.dlb-row .dlb-name'))
    await count(1)

    // The bubble stays open for the next file, nothing is opened, and a press on a button of the row is still only the button's.
    await chrome.locator('#downloads').click()
    const bubble = await overlayPage(app, 'downloads', '.dlb-row.is-completed')
    await drag(bubble, bubble.locator('.dlb-row .dlb-name'))
    await count(2)
    expect(await popoverShown(app, 'overlay=downloads&')).toBe(true)
    expect(await shellCalls(app)).toEqual([])
    await slip(bubble, bubble.locator('.dlb-row [data-action="showInFolder"]'))
    expect(await waitFor(async () => (await shellCalls(app)).length === 1)).toBe(true)

    // On the page the name is a link that opens the file: dragging it opens nothing.
    const page = await openInternalPage(app, chrome, 'downloads')
    await drag(page, row(page, 'file.bin').locator('.dl-name-link'))
    await count(3)
    await slip(page, row(page, 'file.bin').locator('[data-action="showInFolder"]'))
    expect(await waitFor(async () => (await shellCalls(app)).length === 2)).toBe(true)

    await pressCommand(app, 'orivon://downloads', 'sidePanel.toggle')
    const panel = await overlayPage(app, 'side-panel', '.sp-picker')
    await panel.locator('.sp-picker').click()
    await panel.locator('.sp-choice', { hasText: 'Downloads' }).click()
    await drag(panel, panel.locator('.listbox-item', { hasText: 'file.bin' }).locator('.item-title'))
    await count(4)

    await delay(ABSENCE_SETTLE_MS)
    expect(await dragsOf(app)).toEqual([saved, saved, saved, saved])
    expect(await shellCalls(app)).toEqual([`show ${saved.file}`, `show ${saved.file}`])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('drags nothing while a file is held or not finished, and says so when the file is gone', async () => {
  const { app, chrome } = await launchDownloads({ folder: dir })
  try {
    await stubSystem(app)
    await recordDrags(app)
    const files = await visitFiles(app, chrome, server.origin)
    await clickLink(files, '#exe')
    await clickLink(files, '#stall')
    await clickLink(files, '#file')
    const page = await openInternalPage(app, chrome, 'downloads')
    await row(page, 'setup.exe').and(page.locator('.is-held')).waitFor()
    await row(page, 'stall.bin').and(page.locator('.is-progressing')).waitFor()
    await page.locator('.download.is-completed').waitFor()
    await drag(page, row(page, 'setup.exe').locator('.dl-source'))
    await drag(page, row(page, 'stall.bin').locator('.dl-source'))
    await delay(ABSENCE_SETTLE_MS)
    expect(await dragsOf(app)).toEqual([])

    // Kept, a file that runs code is dragged like any other: Orivon still never opens it.
    await row(page, 'setup.exe').locator('[data-action="keep"]').click()
    await page.locator('.download.is-completed.is-danger').waitFor()
    await drag(page, row(page, 'setup.exe').locator('.dl-source'))
    expect(await waitFor(async () => (await dragsOf(app)).length === 1)).toBe(true)
    expect((await dragsOf(app))[0]?.file).toBe(join(dir, 'setup.exe'))

    const plain = page.locator('.download.is-completed:not(.is-danger)')
    const name = await plain.locator('.dl-name').textContent() ?? ''
    await rm(join(dir, name))
    await drag(page, plain.locator('.dl-source'))
    await page.locator('.banner.error', { hasText: `${name} could not be dragged. It may have been moved or deleted.` }).waitFor()
    expect(await dragsOf(app)).toHaveLength(1)
    await writeFile(join(dir, name), '')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
