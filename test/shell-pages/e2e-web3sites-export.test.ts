// Settings > Web3sites, the panel's Export: a site's files, browser storage, permissions and offline reference leave as one
// zip. Browser storage is included only while no tab of the site is open, and cancelling the save dialog changes nothing.
import AdmZip from 'adm-zip'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron, assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab, exportButton, visitInNewTab } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 300_000
const OPEN_NOTE = 'Close this site\'s tabs to import or delete its data.'

it('exports a site as one zip, leaving its browser storage out while a tab of the site is open', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-export-e2e-'))
  const server = await startAppServer()
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await grantApp(app, server.origin, appManifest('export-site', { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
    const site = await visitInNewTab(app, chrome, `${server.origin}/`)
    await pageCall(server, site.view, async () => {
      const orivon = (window as unknown as { orivon: { fs: { writeFile: (p: string, d: Uint8Array) => Promise<void> } } }).orivon
      await orivon.fs.writeFile('kept.txt', new TextEncoder().encode('hello'))
      localStorage.setItem('note', 'stored')
      document.cookie = 'visited=yes; max-age=3600; path=/'
    })

    const page = await openSettings(app, chrome, '/apps')
    const row = await openWeb3site(page, 'Behaviour export-site')
    const save = exportButton(row)
    const status = row.locator('.w3s-status')
    expect(await waitFor(async () => (await status.textContent().catch(() => null)) === OPEN_NOTE)).toBe(true)
    expect(await save.isEnabled() && (await save.textContent())?.includes('Export...') === true).toBe(true)

    // (c) Cancelled: no file, and the line says nothing of an export.
    await save.click()
    await page.waitForTimeout(1500)
    expect(readdirSync(folder)).toEqual([])
    expect(await status.textContent()).toBe(OPEN_NOTE)

    // (b) A tab of the site is open: its files and permissions go, its storage does not.
    const withTab = join(folder, 'with-tab.orivon-site.zip')
    await stubNativeDialogs(app, { save: withTab })
    await save.click()
    expect(await waitFor(async () => (await status.textContent().catch(() => null))?.startsWith('Exported to with-tab.orivon-site.zip') === true)).toBe(true)
    expect(await status.textContent()).toBe('Exported to with-tab.orivon-site.zip: its files and permissions. Browser storage was left out because the site is open; close its tabs and export again to include it.')
    const open = new AdmZip(withTab)
    const openNames = open.getEntries().map((entry) => entry.entryName).sort()
    expect(openNames).toEqual(['files/kept.txt', 'orivon-export.json'])
    expect(JSON.parse(open.readAsText('orivon-export.json'))).toMatchObject({ format: 'orivon-site-export/1', origin: server.origin, storage: { leftOut: 'open' }, permissions: { capabilities: [{ capability: 'fs' }] }, keptOffline: null })

    // (a) No tab is open: the storage comes too.
    await closeSiteTab(app, chrome, site.tabId, server.origin)
    const closed = join(folder, 'closed.orivon-site.zip')
    await stubNativeDialogs(app, { save: closed })
    await save.click()
    expect(await waitFor(async () => (await status.textContent().catch(() => null)) === 'Exported to closed.orivon-site.zip: its files, browser storage and permissions.')).toBe(true)
    const full = new AdmZip(closed)
    const names = full.getEntries().map((entry) => entry.entryName)
    expect(names).toEqual(expect.arrayContaining(['orivon-export.json', 'files/kept.txt', 'storage/local-storage.json', 'storage/cookies.json', 'storage/indexeddb/index.json']))
    expect(full.readAsText('files/kept.txt')).toBe('hello')
    expect(JSON.parse(full.readAsText('storage/local-storage.json'))).toEqual([['note', 'stored']])
    expect((JSON.parse(full.readAsText('storage/cookies.json')) as Array<{ name: string }>).map((cookie) => cookie.name)).toContain('visited')
    expect(JSON.parse(full.readAsText('orivon-export.json'))).toMatchObject({ origin: server.origin, storage: { localStorageItems: 1 }, files: { count: 1, bytes: 5 } })
    expect(readdirSync(folder).sort()).toEqual(['closed.orivon-site.zip', 'with-tab.orivon-site.zip'])
    expect(existsSync(join(folder, '.closed.orivon-site.zip.partial'))).toBe(false)
    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app).includes('uncaught exception')).toBe(false)
  } finally {
    await closeElectron(app)
    await server.close()
    rmSync(folder, { recursive: true, force: true })
  }
}, TEST_TIMEOUT_MS)
