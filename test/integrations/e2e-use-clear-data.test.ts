// Clear browsing data and the standards a site was let use. A site that was allowed a code is asked again after the person
// clears "Site settings and permissions" in Settings, and not after they clear something else: the grant is what the person
// said about the site, and so goes with the rest of what they said about it. A stored file of a site goes with it, and a stored
// file of an integration does not. The site under test is a loopback one, whose grants are held in memory only, so the stored
// files are written beside it the way an earlier run of the browser left them.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-clear-data.test.ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { nodeCodeGrantStorage } from '../../src/broker/grants/node-code-grant-storage.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { askUse, askUseTracked, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const CODE = 'WEB3_SCORE_0_1'
const STORED_SITE = 'https://stored.example'
const STORED_INTEGRATION = integrationPrincipal(STORED_SITE, 'provider') ?? ''
const STORED_ROW = { code: CODE, group: 'read', grantedAt: 1, askedAtInstall: false }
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

/** Whether the profile holds a file of standard-code grants for `principal`. */
const hasStoredGrants = (principal: string): boolean => existsSync(join(userData, 'grants', originHash(principal), 'codes.json'))

/** Opens Settings > Privacy in a tab of its own, presses Clear with only `option` ticked (history is unticked, as it is ticked to start with) and closes that tab, so the site's tab is in front again. */
async function clearOnly (option: string): Promise<void> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('siteSettings.open') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
  const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
  const settingsTab = await activeTabId(chrome)
  await settings.click('a.nav-item:has-text("Privacy")')
  await settings.locator('.clear-option', { hasText: option }).waitFor()
  await settings.locator('.clear-history input').uncheck()
  await settings.locator('.clear-option', { hasText: option }).locator('input').check()
  await settings.click('.clear-actions .btn.danger')
  await settings.click('.clear-actions .btn.danger.armed')
  await settings.waitForFunction(() => Array.from(document.querySelectorAll('.clear-actions p')).some((p) => p.textContent === 'Cleared.'))
  await closeSiteTab(app, chrome, settingsTab, 'orivon://settings')
}

it('[app:clear-data-forgets-code-grants] a site allowed a standard is asked again after Clear browsing data forgets site settings, and not after another clear', async () => {
  await registerBareSite(app, site.origin, 'use-clear-data')
  const first = await visit(app, chrome, `${site.origin}/`)

  const asked = askUseTracked(site, first, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: CODE }] })
  const storage = nodeCodeGrantStorage(userData)
  storage.write(STORED_SITE, [STORED_ROW])
  storage.write(STORED_INTEGRATION, [STORED_ROW])

  // Another clear leaves everything: the site uses the standard with no question, and both stored files stay.
  await clearOnly('Saved zoom levels')
  expect(await askUse(site, first, [CODE])).toMatchObject({ handles: [{ code: CODE }] })
  expect(await questionGone(app)).toBe(true)
  expect([hasStoredGrants(STORED_SITE), hasStoredGrants(STORED_INTEGRATION)]).toEqual([true, true])

  // Site settings and permissions takes the site's grants, in memory and from the disk, and not the integration's: the next ask is a question.
  await clearOnly('Site settings and permissions')
  expect(await waitFor(() => !hasStoredGrants(STORED_SITE))).toBe(true)
  expect(hasStoredGrants(STORED_INTEGRATION)).toBe(true)
  const reasked = askUseTracked(site, first, [CODE])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await reasked.outcome).toEqual({ error: 'denied' })
  expect(hasStoredGrants(STORED_INTEGRATION)).toBe(true)
}, QA_TEST_TIMEOUT_MS * 2)
