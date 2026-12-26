// Settings > Web3sites, the panel's Import: an export made by Orivon brings back a site's files, browser storage and the
// permissions the person gives again; an export from another site, a damaged one and an import while a tab is open change
// nothing; Folder... leads to the folder path, which replaces files only. Cookies of a parent domain and of a sibling host
// survive an import into a host with several labels.
import AdmZip from 'adm-zip'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { closeElectron, assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, readSwitches, stubNativeDialogs, switchRow, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab, deleteButton, exportButton, importButton, userDataOf, visitInNewTab } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 300_000
const OPEN_NOTE = 'Close this site\'s tabs to import or delete its data.'

type Orivon = { orivon: { fs: { writeFile: (p: string, d: Uint8Array) => Promise<void> } } }

/** The names under `dir`, folders with a trailing slash, sorted. */
function tree (dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? [`${prefix}${entry.name}/`, ...tree(join(dir, entry.name), `${prefix}${entry.name}/`)] : [`${prefix}${entry.name}`]).sort()
}

/** What the page of a site reads of its own storage. */
async function readStorage (): Promise<{ note: string | null, cookie: boolean, record: string | null }> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('kept', 1)
    open.onupgradeneeded = () => { open.result.createObjectStore('s') }
    open.onsuccess = () => { resolve(open.result) }
    open.onerror = () => { reject(open.error) }
  })
  const record = await new Promise<string | null>((resolve, reject) => {
    const get = db.transaction('s', 'readonly').objectStore('s').get('k')
    get.onsuccess = () => { resolve(typeof get.result === 'string' ? get.result : null) }
    get.onerror = () => { reject(get.error) }
  })
  db.close()
  return { note: localStorage.getItem('note'), cookie: document.cookie.includes('visited=yes'), record }
}

/** Opens the panel of the site and returns its row. */
async function rowOf (page: Page, name: string): Promise<Locator> {
  return await openWeb3site(page, name)
}

/** Presses Import... and answers the choice with the button given. */
async function chooseImport (app: ElectronApplication, row: Locator, button: 'Export file...' | 'Folder...'): Promise<void> {
  await importButton(row).click()
  const choice = await waitQuestion(app)
  expect((await readQuestion(choice)).buttons).toEqual(['Cancel', 'Export file...', 'Folder...'])
  await answerQuestion(app, button)
}

const statusOf = (row: Locator): Locator => row.locator('.w3s-status').first()

it('brings back what an export held: files, browser storage and the permissions the person gives again', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-import-e2e-'))
  const exportPath = join(folder, 'round-trip.orivon-site.zip')
  const server = await startAppServer()
  const other = await startAppServer()
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    const manifest = appManifest('import-round', { fs: { quotaBytes: 1_048_576 }, secrets: {}, net: { tcp: { connect: ['127.0.0.1:9'] } } })
    await grantApp(app, server.origin, manifest, [{ capability: 'fs', patterns: [] }, { capability: 'secrets', patterns: [] }])
    const site = await visitInNewTab(app, chrome, `${server.origin}/`)
    await pageCall(server, site.view, async () => {
      await (window as unknown as Orivon).orivon.fs.writeFile('kept.txt', new TextEncoder().encode('hello'))
      localStorage.setItem('note', 'stored')
      document.cookie = 'visited=yes; max-age=3600; path=/'
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('kept', 1)
        open.onupgradeneeded = () => { open.result.createObjectStore('s') }
        open.onsuccess = () => { resolve(open.result) }
        open.onerror = () => { reject(open.error) }
      })
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('s', 'readwrite')
        tx.objectStore('s').put('indexed', 'k')
        tx.oncomplete = () => { resolve() }
        tx.onerror = () => { reject(tx.error) }
      })
      db.close()
    })
    const files = join(await userDataOf(app), 'app-data', originHash(server.origin), 'files')

    const page = await openSettings(app, chrome, '/apps')
    const row = await rowOf(page, 'Behaviour import-round')
    // (e) A tab of the site is open: Import waits, with the note Delete shows.
    expect(await waitFor(async () => (await statusOf(row).textContent().catch(() => null)) === OPEN_NOTE)).toBe(true)
    expect(await importButton(row).isDisabled()).toBe(true)
    await closeSiteTab(app, chrome, site.tabId, server.origin)
    expect(await waitFor(async () => await importButton(row).isEnabled())).toBe(true)

    // Export, Delete.
    await stubNativeDialogs(app, { save: exportPath })
    await exportButton(row).click()
    expect(await waitFor(async () => (await statusOf(row).textContent().catch(() => null))?.startsWith('Exported to round-trip.orivon-site.zip: its files, browser storage and permissions') === true)).toBe(true)
    const exported = new AdmZip(exportPath)
    expect(exported.getEntries().map((entry) => entry.entryName)).toEqual(expect.arrayContaining(['orivon-export.json', 'files/kept.txt', 'storage/cookies.json', 'storage/indexeddb/index.json']))
    const remove = deleteButton(row)
    await remove.click()
    await waitFor(async () => (await remove.textContent()) === 'Click again to delete')
    await remove.click()
    expect(await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour import-round' }).count() === 0, 30_000)).toBe(true)
    expect(existsSync(files)).toBe(false)

    // The site is registered again (the one grant it keeps shows its row), so its permissions can be asked about.
    await grantApp(app, server.origin, manifest, [{ capability: 'tcp.connect', patterns: ['127.0.0.1:9'] }])
    // A grant made through the test hook publishes nothing, so the page reads the list again.
    await page.reload()
    await page.waitForSelector('.layout')
    const again = await rowOf(page, 'Behaviour import-round')

    // (b) An export from another site is refused with the words, and nothing changes.
    const otherPath = join(folder, 'other.orivon-site.zip')
    const otherZip = new AdmZip(exportPath)
    const otherManifest = JSON.parse(otherZip.readAsText('orivon-export.json')) as Record<string, unknown>
    otherZip.updateFile('orivon-export.json', Buffer.from(JSON.stringify({ ...otherManifest, origin: other.origin })))
    otherZip.writeZip(otherPath)
    await stubNativeDialogs(app, { open: [otherPath] })
    await chooseImport(app, again, 'Export file...')
    expect(await waitFor(async () => (await statusOf(again).textContent().catch(() => null))?.startsWith('This export is from ') === true)).toBe(true)
    expect(await statusOf(again).textContent()).toMatch(/^This export is from .*127\.0\.0\.1:\d+, not .*127\.0\.0\.1:\d+\. Import it from that site's row\.$/)
    expect(existsSync(files)).toBe(false)

    // (d) A tampered zip with a `../` entry is refused, and nothing changes.
    const tamperedPath = join(folder, 'tampered.orivon-site.zip')
    const tampered = new AdmZip(exportPath)
    tampered.addFile('placeholder', Buffer.from('evil'))
    const planted = tampered.getEntries().at(-1)
    if (planted === undefined) throw new Error('no entry added')
    planted.entryName = 'files/../../evil.txt'
    tampered.writeZip(tamperedPath)
    await stubNativeDialogs(app, { open: [tamperedPath] })
    await chooseImport(app, again, 'Export file...')
    expect(await waitFor(async () => (await statusOf(again).textContent().catch(() => null))?.startsWith('This export is damaged:') === true)).toBe(true)
    expect(existsSync(files)).toBe(false)
    expect(existsSync(join(files, '..', '..', 'evil.txt'))).toBe(false)

    // (a) Replace, then Give with one row off.
    await stubNativeDialogs(app, { open: [exportPath] })
    await chooseImport(app, again, 'Export file...')
    const replace = await waitQuestion(app)
    await replace.waitForSelector('.q:not(.arming)')
    const said = await readQuestion(replace)
    expect(said).toMatchObject({ warning: true, buttons: ['Cancel', 'Replace'] })
    expect(said.title).toMatch(/^Replace what .*127\.0\.0\.1:\d+.* keeps\?$/)
    expect(said.message).toBe('Its files and browser storage are replaced by the ones in this export. What it keeps now is lost.')
    expect(said.detail).toMatch(/^round-trip\.orivon-site\.zip\nFiles: 1 \(5 bytes\)\nBrowser storage: \d+ cookies?, \d+ databases?, \d+ items?\nExported \d{1,2} \w+ \d{4}$/)
    await answerQuestion(app, 'Replace')
    const permissions = await waitQuestion(app)
    await permissions.waitForSelector('.q:not(.arming)')
    expect((await readSwitches(permissions)).map((entry) => entry.capability).sort()).toEqual(['fs', 'secrets'])
    // The secrets row is high risk, so it is the person's to switch on; the files row starts on.
    expect((await readSwitches(permissions)).filter((entry) => entry.on).map((entry) => entry.capability)).toEqual(['fs'])
    await switchRow(permissions, 'secrets')
    await switchRow(permissions, 'fs', false)
    await answerQuestion(app, 'Give')
    expect(await waitFor(async () => (await statusOf(again).textContent().catch(() => null)) === 'Imported its files, browser storage and 1 permission from round-trip.orivon-site.zip.')).toBe(true)
    expect(readFileSync(join(files, 'kept.txt'), 'utf8')).toBe('hello')

    // Only the switched-on grant is held (and the one the site had before): secrets on, files off.
    const held = async (capability: string): Promise<boolean> => await again.locator(`.perm[data-capability="${capability}"] input`).isChecked()
    expect(await waitFor(async () => await held('secrets'))).toBe(true)
    expect(await held('fs')).toBe(false)

    // The reopened site reads its storage back.
    const reopened = await visitInNewTab(app, chrome, `${server.origin}/`)
    expect(await pageCall(server, reopened.view, readStorage)).toEqual({ note: 'stored', cookie: true, record: 'indexed' })
    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app).includes('uncaught exception')).toBe(false)
  } finally {
    await closeElectron(app)
    await server.close()
    await other.close()
    rmSync(folder, { recursive: true, force: true })
  }
}, TEST_TIMEOUT_MS)

it('leads Folder... to the folder path, which replaces the files and leaves the browser storage and the permissions', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-import-folder-choice-'))
  const chosen = join(folder, 'home')
  mkdirSync(join(chosen, 'sub'), { recursive: true })
  writeFileSync(join(chosen, 'a.txt'), 'a')
  writeFileSync(join(chosen, 'sub', 'b.txt'), 'bb')
  const server = await startAppServer()
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await grantApp(app, server.origin, appManifest('import-choice', { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
    const site = await visitInNewTab(app, chrome, `${server.origin}/`)
    await pageCall(server, site.view, async () => {
      await (window as unknown as Orivon).orivon.fs.writeFile('old.txt', new TextEncoder().encode('old'))
      localStorage.setItem('note', 'stored')
    })
    const files = join(await userDataOf(app), 'app-data', originHash(server.origin), 'files')
    await closeSiteTab(app, chrome, site.tabId, server.origin)
    const page = await openSettings(app, chrome, '/apps')
    const row = await rowOf(page, 'Behaviour import-choice')
    await stubNativeDialogs(app, { open: [chosen] })
    await chooseImport(app, row, 'Folder...')
    const asked = await waitQuestion(app)
    expect((await readQuestion(asked)).message).toBe('Its files are replaced by the 2 files (3 bytes) in home.')
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await statusOf(row).textContent().catch(() => null)) === 'Imported 2 files (3 bytes) from home. Browser storage from another app is not imported.')).toBe(true)
    expect(tree(files)).toEqual(['a.txt', 'sub/', 'sub/b.txt'])
    expect(await row.locator('.perm[data-capability="fs"] input').isChecked()).toBe(true)
    const reopened = await visitInNewTab(app, chrome, `${server.origin}/`)
    expect((await pageCall(server, reopened.view, readStorage)).note).toBe('stored')
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
    await server.close()
    rmSync(folder, { recursive: true, force: true })
  }
}, TEST_TIMEOUT_MS)

/** The cookies of the shared session, as name, value and domain. */
async function cookiesOf (app: ElectronApplication): Promise<Array<{ name: string, value: string, domain: string }>> {
  return await app.evaluate(async ({ session }) => (await session.defaultSession.cookies.get({})).map((cookie) => ({ name: cookie.name, value: cookie.value, domain: cookie.domain ?? '' })))
}

it('removes only the cookies of the host it imports into: a parent domain\'s and a sibling host\'s of the same name survive', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-import-cookies-'))
  const exportPath = join(folder, 'cookies.orivon-site.zip')
  const server = await startAppServer()
  const port = new URL(server.origin).port
  const origin = `http://a.app.localhost:${port}`
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await grantApp(app, origin, appManifest('import-cookies', { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
    const set = async (details: { url: string, name: string, value: string, domain?: string }): Promise<void> => {
      await app.evaluate(async ({ session }, cookie) => { await session.defaultSession.cookies.set({ ...cookie, path: '/', expirationDate: Math.floor(Date.now() / 1000) + 3600 }) }, details)
    }
    await set({ url: `${origin}/`, name: 'dup', value: 'host' })
    await set({ url: `${origin}/`, name: 'dup', value: 'parent', domain: '.app.localhost' })
    await set({ url: `http://b.app.localhost:${port}/`, name: 'dup', value: 'sibling' })
    const before = await cookiesOf(app)
    expect(before.filter((cookie) => cookie.name === 'dup').map((cookie) => `${cookie.domain}=${cookie.value}`).sort()).toEqual(['.app.localhost=parent', 'a.app.localhost=host', 'b.app.localhost=sibling'])

    const page = await openSettings(app, chrome, '/apps')
    const row = await rowOf(page, 'Behaviour import-cookies')
    await stubNativeDialogs(app, { save: exportPath })
    await exportButton(row).click()
    expect(await waitFor(async () => (await statusOf(row).textContent().catch(() => null))?.startsWith('Exported to cookies.orivon-site.zip: its files, browser storage') === true)).toBe(true)
    // The host's own cookie changes after the export, so the import must put the exported value back.
    await set({ url: `${origin}/`, name: 'dup', value: 'changed' })
    await stubNativeDialogs(app, { open: [exportPath] })
    await chooseImport(app, row, 'Export file...')
    await waitQuestion(app)
    await answerQuestion(app, 'Replace')
    const permissions = await waitQuestion(app)
    expect((await readQuestion(permissions)).buttons).toEqual(['Not now', 'Give'])
    await answerQuestion(app, 'Not now')
    expect(await waitFor(async () => (await statusOf(row).textContent().catch(() => null))?.startsWith('Imported its files and browser storage from cookies.orivon-site.zip') === true)).toBe(true)
    const after = await cookiesOf(app)
    expect(after.filter((cookie) => cookie.name === 'dup').map((cookie) => `${cookie.domain}=${cookie.value}`).sort()).toEqual(['.app.localhost=parent', 'a.app.localhost=host', 'b.app.localhost=sibling'])
  } finally {
    await closeElectron(app)
    await server.close()
    rmSync(folder, { recursive: true, force: true })
  }
}, TEST_TIMEOUT_MS)
