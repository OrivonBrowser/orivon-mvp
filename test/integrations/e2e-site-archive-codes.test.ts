// Settings > Web3sites, Export and Import with a site that holds a code grant (`orivon.use`): the grant leaves in the archive as
// data and is asked about again on import, in the same question as the permissions, with the words and the risk of the code
// prompt. A code this browser does not describe is named without a switch, Not now gives nothing back, and Give remembers
// exactly the rows left on, so the site's page then gets its handle with no question.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-site-archive-codes.test.ts
import AdmZip from 'adm-zip'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron, assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, readSwitches, stubNativeDialogs, switchRow, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab, deleteButton, exportButton, importButton, visitInNewTab } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { askUse, askUseTracked, readRows } from './use-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 300_000
const SCORE = 'WEB3_SCORE_0_1'
const NOT_DESCRIBED = 'WIDGET_0_1 · not described by this browser'

const statusOf = (row: Locator): Locator => row.locator('.w3s-status').first()

it('carries a remembered code grant in the export, asks about it again on import, and restores only what is given', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-archive-codes-'))
  const exportPath = join(folder, 'codes.orivon-site.zip')
  const widgetPath = join(folder, 'widget.orivon-site.zip')
  const server = await startAppServer()
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    const manifest = appManifest('site-archive-codes', { fs: { quotaBytes: 1_048_576 } })
    await grantApp(app, server.origin, manifest, [{ capability: 'fs', patterns: [] }])
    const site = await visitInNewTab(app, chrome, `${server.origin}/`)
    await pageCall(server, site.view, async () => {
      await (window as unknown as { orivon: { fs: { writeFile: (p: string, d: Uint8Array) => Promise<void> } } }).orivon.fs.writeFile('kept.txt', new TextEncoder().encode('hello'))
    })

    // The site asks for the score and the person remembers it.
    const asked = askUseTracked(server, site.view, [SCORE])
    await waitQuestion(app)
    await answerQuestion(app, 'Allow on this site')
    expect(await asked.outcome).toMatchObject({ handles: [{ code: SCORE }] })
    await closeSiteTab(app, chrome, site.tabId, server.origin)

    // Export: the grant is in the manifest as data, and nothing else of the code is.
    const page = await openSettings(app, chrome, '/apps')
    const row = await openWeb3site(page, 'Behaviour site-archive-codes')
    await stubNativeDialogs(app, { save: exportPath })
    await exportButton(row).click()
    expect(await waitFor(async () => (await statusOf(row).textContent().catch(() => null))?.startsWith('Exported to codes.orivon-site.zip') === true)).toBe(true)
    const exported = JSON.parse(new AdmZip(exportPath).readAsText('orivon-export.json')) as { permissions: { codeGrants?: unknown } }
    expect(exported.permissions.codeGrants).toEqual([{ code: SCORE, groups: ['read'] }])

    // Delete forgets the grant with the rest; the site is registered again with the one permission it kept.
    const remove = deleteButton(row)
    await remove.click()
    await waitFor(async () => (await remove.textContent()) === 'Click again to delete')
    await remove.click()
    expect(await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour site-archive-codes' }).count() === 0, 30_000)).toBe(true)
    await grantApp(app, server.origin, manifest, [{ capability: 'fs', patterns: [] }])
    await page.reload()
    await page.waitForSelector('.layout')
    const again = await openWeb3site(page, 'Behaviour site-archive-codes')

    // An export that also names a code the site never held and one this browser does not describe: the second has no switch.
    const widget = new AdmZip(exportPath)
    const widgetManifest = JSON.parse(widget.readAsText('orivon-export.json')) as { permissions: Record<string, unknown> }
    widgetManifest.permissions['codeGrants'] = [{ code: 'ETH_NET_0_1', groups: ['read', 'broadcast'] }, { code: SCORE, groups: ['read'] }, { code: 'WIDGET_0_1', groups: ['draw'] }]
    widget.updateFile('orivon-export.json', Buffer.from(JSON.stringify(widgetManifest)))
    widget.writeZip(widgetPath)

    const importFrom = async (path: string): Promise<Page> => {
      await stubNativeDialogs(app, { open: [path] })
      await importButton(again).click()
      await waitQuestion(app)
      await answerQuestion(app, 'Export file...')
      await waitQuestion(app)
      await answerQuestion(app, 'Replace')
      const permissions = await waitQuestion(app)
      await permissions.waitForSelector('.q:not(.arming)')
      return permissions
    }

    // Not now gives nothing back, of either kind (the end of this test asks the page what it holds).
    const first = await importFrom(widgetPath)
    const said = await readQuestion(first)
    expect(said.buttons).toEqual(['Not now', 'Give'])
    expect(said.detail).toContain(NOT_DESCRIBED)
    const rows = await readRows(first)
    expect(rows.map((entry) => entry.id)).toEqual(['fs', 'r0', 'r1', 'r2'])
    expect(rows.map((entry) => entry.tag)).toEqual(['', 'ETH_NET_0_1', 'ETH_NET_0_1', SCORE])
    expect(rows.slice(1).map((entry) => entry.risk)).toEqual(['Medium', 'Low', 'Low'])
    expect(rows.every((entry) => entry.on)).toBe(true)
    expect(rows[3]?.words).toBe('See what your Web3 Score provider says about other sites')
    expect(rows.some((entry) => entry.tag === 'WIDGET_0_1')).toBe(false)
    await answerQuestion(app, 'Not now')
    expect(await waitFor(async () => (await statusOf(again).textContent().catch(() => null))?.startsWith('Imported its files') === true)).toBe(true)
    expect(await statusOf(again).textContent()).not.toContain('permission')

    // The genuine export: the code row follows the permission row, and Give restores the one left on.
    const second = await importFrom(exportPath)
    expect((await readSwitches(second)).map((entry) => entry.capability)).toEqual(['fs', 'r0'])
    expect((await readRows(second)).map((entry) => entry.tag)).toEqual(['', SCORE])
    expect((await readQuestion(second)).detail).not.toContain('not described')
    await switchRow(second, 'fs', false)
    await answerQuestion(app, 'Give')
    expect(await waitFor(async () => (await statusOf(again).textContent().catch(() => null)) === 'Imported its files, browser storage and 1 permission from codes.orivon-site.zip.')).toBe(true)

    // The page gets its handle without a question, and the code only the first export named, which Not now left alone, is still asked.
    const restored = await visitInNewTab(app, chrome, `${server.origin}/`)
    expect(await askUse(server, restored.view, [SCORE])).toMatchObject({ handles: [{ code: SCORE, functions: ['websiteScore'] }] })
    expect(await questionGone(app)).toBe(true)
    const other = askUseTracked(server, restored.view, ['ETH_NET_0_1'])
    expect((await readRows(await waitQuestion(app))).map((entry) => entry.tag)).toEqual(['ETH_NET_0_1', 'ETH_NET_0_1'])
    await answerQuestion(app, 'Not now')
    expect(await other.outcome).toEqual({ error: 'denied' })
    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app).includes('uncaught exception')).toBe(false)
  } finally {
    await closeElectron(app)
    await server.close()
    rmSync(folder, { recursive: true, force: true })
  }
}, TEST_TIMEOUT_MS)
