// Clear browsing data and the standards a site was let use. A site that was allowed a code is asked again after the person
// clears "Site settings and permissions" in Settings, and not after they clear something else: the grant is what the person
// said about the site, and so goes with the rest of what they said about it. The stored file goes with it.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-clear-data.test.ts
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { askUse, askUseTracked, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const CODE = 'WEB3_SCORE_0_1'
const PAGE = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>site</title><body>site</body>' }

let app: ElectronApplication
let chrome: Page
let site: AppServer
let userData: string

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  site = await startAppServer({ '/': PAGE })
  userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await site.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The folders of the profile's grants that hold a file of standard-code grants. */
const codeGrantFiles = (): string[] => {
  const root = join(userData, 'grants')
  return existsSync(root) ? readdirSync(root).filter((entry) => existsSync(join(root, entry, 'codes.json'))) : []
}

/** Opens Settings > Privacy and presses Clear with only `option` ticked (history is unticked, as it is ticked to start with). */
async function clearOnly (option: string): Promise<void> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('siteSettings.open') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
  const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
  await settings.click('a.nav-item:has-text("Privacy")')
  await settings.locator('.clear-option', { hasText: option }).waitFor()
  await settings.locator('.clear-history input').uncheck()
  await settings.locator('.clear-option', { hasText: option }).locator('input').check()
  await settings.click('.clear-actions .btn.danger')
  await settings.click('.clear-actions .btn.danger.armed')
  await settings.waitForFunction(() => Array.from(document.querySelectorAll('.clear-actions p')).some((p) => p.textContent === 'Cleared.'))
}

it('[app:clear-data-forgets-code-grants] a site allowed a standard is asked again after Clear browsing data forgets site settings, and not after another clear', async () => {
  await registerBareSite(app, site.origin, 'use-clear-data')
  const first = await visit(app, chrome, `${site.origin}/`)

  const asked = askUseTracked(site, first, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: CODE }] })
  expect(await waitFor(() => codeGrantFiles().length === 1)).toBe(true)

  // Another clear leaves it: the site uses the standard with no question.
  await clearOnly('Saved zoom levels')
  const again = await visit(app, chrome, `${site.origin}/`)
  expect(await askUse(site, again, [CODE])).toMatchObject({ handles: [{ code: CODE }] })
  expect(await questionGone(app)).toBe(true)
  expect(codeGrantFiles()).toHaveLength(1)

  // Site settings and permissions takes it, in memory and from the disk: the next ask is a question.
  await clearOnly('Site settings and permissions')
  expect(await waitFor(() => codeGrantFiles().length === 0)).toBe(true)
  const after = await visit(app, chrome, `${site.origin}/`)
  const reasked = askUseTracked(site, after, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await reasked.outcome).toEqual({ error: 'denied' })
  expect(codeGrantFiles()).toHaveLength(0)
}, QA_TEST_TIMEOUT_MS * 2)
