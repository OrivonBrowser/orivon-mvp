// What an integration says of itself in a bug report (`orivonIntegration.report`), in the running shell: the facts stand in the report under
// the integration's name with the technical details, the words it offers join only when the person ticks its box, which is off for each
// report, and a statement that breaks a rule is dropped whole while the one before stays. The node of test/apps/integrations/node-pages/eth/
// is the integration.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-report-facts.test.ts
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { reportPageOf } from '../../src/packages/agent/e2e/builtin-agent-report-support.js'
import { launchNode, seam } from './channel-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 300_000
const FACTS = { 'calls.answered': 3, ready: true, road: 'direct' }
const WORDS = 'The node read the chain through its own route.\nNothing else happened.'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Report { readonly description: string, readonly diagnostics: { readonly integrationReports: ReadonlyArray<{ readonly name: string, readonly facts: Record<string, unknown> }> } | null }

it('[app:integration-says-its-facts-in-a-bug-report] what an integration reports stands under its name, its words join only when its box is ticked, and a statement that breaks a rule is dropped whole', async () => {
  await runPhase('integration-report-facts', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[integration-report-facts] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const run = await launchNode()
    try {
      const say = async (statement: { readonly facts: unknown, readonly detail?: string }): Promise<void> => { await seam(run.app, 'call', run.node, 'reportFacts', statement) }
      await say({ facts: FACTS, detail: WORDS })
      // A second statement that breaks a rule (a key in capitals) changes nothing.
      await say({ facts: { Answered: 4 }, detail: 'these words are dropped' })

      const chrome = findChrome(run.app)
      await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
      expect(await waitFor(() => reportPageOf(run.app) !== undefined)).toBe(true)
      const page = reportPageOf(run.app) as Page
      await page.waitForSelector('#report-what')
      const previewWhere = async (ok: (report: Report) => boolean): Promise<Report> => {
        let last = {} as Report
        const held = await waitFor(async () => { last = ((await readReportPreview(page)).report ?? {}) as unknown as Report; return ok(last) }, 30_000)
        expect(held, JSON.stringify(last).slice(0, 600)).toBe(true)
        return last
      }

      await page.fill('#report-what', 'The node is slow')
      const box = page.locator('input[id^="report-detail-"]')
      await box.waitFor()
      const first = await previewWhere((report) => report.description === 'The node is slow' && (report.diagnostics?.integrationReports.length ?? 0) === 1)
      check('the facts stand under the integration\'s name, the dropped statement left out', JSON.stringify(first.diagnostics?.integrationReports[0]?.facts) === JSON.stringify(FACTS) && first.diagnostics?.integrationReports[0]?.name !== '', JSON.stringify(first.diagnostics?.integrationReports))
      check('its words are not in the report while its box is unticked', !(await box.isChecked()) && !JSON.stringify(first).includes('through its own route'))
      check('the form says the facts in plain words', ((await page.locator('#report-plain').textContent()) ?? '').includes('calls.answered: 3'))

      await box.check()
      const ticked = await previewWhere((report) => report.description.includes('through its own route'))
      check('ticked, its words join under what the person wrote, between marks and quoted', ticked.description.startsWith('The node is slow\n\n--- details from ') && ticked.description.includes('\n> The node read the chain through its own route.\n> Nothing else happened.\n--- end of the details from '), ticked.description)
      const shown = (await page.locator('[id^="report-detail-text-"]').textContent()) ?? ''
      check('and they are shown in full below the box', ticked.description.endsWith(shown) && shown !== '', shown)

      await box.uncheck()
      const after = await previewWhere((report) => !report.description.includes('through its own route'))
      check('unticked, they are gone', after.description === 'The node is slow', after.description)
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)
