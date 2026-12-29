// Settings > Web3sites, the panel's Import, choosing Folder...: a plain folder replaces the files a site keeps and nothing else. A folder that holds a link is
// refused with nothing changed, Cancel on the question changes nothing, and while a tab of the site is open the button waits.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { closeElectron, assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab, importButton, userDataOf, visitInNewTab } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 300_000
const OPEN_NOTE = 'Close this site\'s tabs to import or delete its data.'

type FsPage = { orivon: { fs: { writeFile: (p: string, d: Uint8Array) => Promise<void>, readFile: (p: string) => Promise<Uint8Array> } } }

/** The names under `dir`, folders with a trailing slash, sorted. */
function tree (dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? [`${prefix}${entry.name}/`, ...tree(join(dir, entry.name), `${prefix}${entry.name}/`)] : [`${prefix}${entry.name}`]).sort()
}

it('replaces a site\'s files with a plain folder, keeping its browser storage and permissions, and refuses what it must', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-import-folder-e2e-'))
  const chosen = join(folder, 'lounge-home')
  mkdirSync(join(chosen, 'users'), { recursive: true })
  writeFileSync(join(chosen, 'config.js'), 'module.exports = {}')
  writeFileSync(join(chosen, 'users', 'alice.json'), '{"networks":[]}')
  const linked = join(folder, 'linked')
  mkdirSync(linked)
  writeFileSync(join(linked, 'a.txt'), 'a')
  symlinkSync(join(chosen, 'config.js'), join(linked, 'elsewhere'))

  const server = await startAppServer()
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await grantApp(app, server.origin, appManifest('import-folder', { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
    const site = await visitInNewTab(app, chrome, `${server.origin}/`)
    await pageCall(server, site.view, async () => {
      const orivon = (window as unknown as FsPage).orivon
      await orivon.fs.writeFile('kept.txt', new TextEncoder().encode('hello'))
      localStorage.setItem('note', 'stored')
    })
    const files = join(await userDataOf(app), 'app-data', originHash(server.origin), 'files')

    const page = await openSettings(app, chrome, '/apps')
    const row = await openWeb3site(page, 'Behaviour import-folder')
    const bring = importButton(row)
    const status = row.locator('.w3s-status')
    // (c) A tab of the site is open: the button waits, with the same note as Delete.
    expect(await waitFor(async () => (await status.textContent().catch(() => null)) === OPEN_NOTE)).toBe(true)
    expect(await bring.isDisabled() && (await bring.textContent())?.includes('Import...') === true).toBe(true)
    await closeSiteTab(app, chrome, site.tabId, server.origin)
    expect(await waitFor(async () => await bring.isEnabled())).toBe(true)

    /** Presses Import and answers the choice with Folder..., as a person coming from a desktop app does. */
    const chooseFolder = async (): Promise<void> => {
      await bring.click()
      const choice = await waitQuestion(app)
      expect((await readQuestion(choice)).buttons).toEqual(['Cancel', 'Export file...', 'Folder...'])
      await answerQuestion(app, 'Folder...')
    }

    // (b) A folder with a link is refused with the words, before any question, and nothing changes.
    await stubNativeDialogs(app, { open: [linked] })
    await chooseFolder()
    expect(await waitFor(async () => (await status.textContent().catch(() => null))?.startsWith('This folder holds a link to somewhere else') === true)).toBe(true)
    expect(await status.textContent()).toBe('This folder holds a link to somewhere else (elsewhere), which Orivon does not import.')
    expect(tree(files)).toEqual(['kept.txt'])

    // (d) Cancel on the question changes nothing.
    await stubNativeDialogs(app, { open: [chosen] })
    await chooseFolder()
    const asked = await waitQuestion(app)
    const said = await readQuestion(asked)
    expect(said.title).toMatch(/^Replace the files of .*127\.0\.0\.1.*\?$/)
    expect(said).toMatchObject({
      message: 'Its files are replaced by the 2 files (34 bytes) in lounge-home.',
      detail: 'Its browser storage and permissions stay as they are. Browser storage from another app, such as a desktop app\'s own database, is not imported.',
      buttons: ['Cancel', 'Replace'],
      warning: true
    })
    await answerQuestion(app, 'Cancel')
    await page.waitForTimeout(1500)
    expect(tree(files)).toEqual(['kept.txt'])
    expect(await status.count()).toBe(0)

    // (a) Replace: the files folder equals the chosen folder, and the storage and the grant are still the site's.
    await chooseFolder()
    await waitQuestion(app)
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await status.textContent().catch(() => null))?.startsWith('Imported 2 files') === true)).toBe(true)
    expect(await status.textContent()).toBe('Imported 2 files (34 bytes) from lounge-home. Browser storage from another app is not imported.')
    expect(tree(files)).toEqual(['config.js', 'users/', 'users/alice.json'])
    expect(readFileSync(join(files, 'users', 'alice.json'), 'utf8')).toBe('{"networks":[]}')
    expect(readdirSync(join(files, '..')).filter((name) => name.startsWith('files.'))).toEqual([])
    expect(existsSync(chosen)).toBe(true)
    const again = await visitInNewTab(app, chrome, `${server.origin}/`)
    const seen = await pageCall(server, again.view, async () => {
      const orivon = (window as unknown as FsPage).orivon
      return { note: localStorage.getItem('note'), config: new TextDecoder().decode(await orivon.fs.readFile('config.js')) }
    })
    expect(seen).toEqual({ note: 'stored', config: 'module.exports = {}' })
    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app).includes('uncaught exception')).toBe(false)
  } finally {
    await closeElectron(app)
    await server.close()
    rmSync(folder, { recursive: true, force: true })
  }
}, TEST_TIMEOUT_MS)
