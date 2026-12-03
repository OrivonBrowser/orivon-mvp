// Visual QA of the Uses page of the site info popover for a site that holds a metered group: the row of the AI model carries the day's use against its
// daily budget and a box to change it, under its switch, and the row of a group nothing meters carries none; and the same page when the person switched
// off the standard of one of the rows, which is drawn dim with "Off in Standards" under it. Light and dark, audited, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { localDay } from '../../src/broker/grants/meter-ledger.js'
import { nodeCodeGrantStorage } from '../../src/broker/grants/node-code-grant-storage.js'
import { nodeMeterStorage } from '../../src/broker/grants/node-meter-storage.js'
import { closeSiteInfo, openSiteInfo, readUses } from '../integrations/use-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../support/qa-visual.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
const LLM = 'LLM_0_1'

let server: FixtureServer
beforeAll(async () => {
  server = await startServer((_req, res) => {
    html(res, '<!doctype html><meta charset="utf-8"><title>Fixture page</title><body style="font:16px sans-serif;margin:32px"><h1>Fixture page</h1><p>Plain content served from 127.0.0.1.</p>')
  })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The fixture page's origin, an ordinary website, holds the AI model under a budget of 50,000 tokens with 31,250 of them used today, and a group nothing meters. */
function seedWebsite (dir: string): void {
  const origin = server.origin
  nodeCodeGrantStorage(dir).write(origin, [
    { code: LLM, group: 'respond', grantedAt: Date.UTC(2026, 9, 3), askedAtInstall: false, dailyBudget: 50_000 },
    { code: 'ETH_NET_0_1', group: 'read', grantedAt: Date.UTC(2026, 9, 3), askedAtInstall: false }
  ])
  nodeMeterStorage(dir).write(origin, [{ code: LLM, group: 'respond', day: localDay(Date.now()), used: 31_250 }])
}

for (const scheme of SCHEMES) {
  it(`the Uses page of a site that holds the AI model shows the day's use against its budget and a box to change it, and a group nothing meters shows none (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedWebsite })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the daily budget on the Uses page', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        const popup = await openSiteInfo(app, chrome)
        await popup.click('#uses-summary')
        await popup.waitForSelector('#uses-list')
        await popup.mouse.move(1, 1)
        const rows = await readUses(popup)
        check(`the page lists the AI model and the Ethereum network (${JSON.stringify(rows.map((row) => row.words))})`, rows.map((row) => row.words).join('|') === 'Ethereum network (read)|AI model (respond)')
        const budgets = await popup.locator('#uses-list .use-row').evaluateAll((list) => list.map((row) => [row.querySelector('.budget-use')?.textContent ?? null, row.querySelector<HTMLInputElement>('.budget-input')?.value ?? null, row.querySelector('.budget-after')?.textContent ?? null]))
        check(`only the AI model carries its use and a box (${JSON.stringify(budgets)})`, JSON.stringify(budgets) === JSON.stringify([[null, null, null], ['31,250 of 50,000 tokens used today', '50,000', 'tokens a day']]))
        const fits = await popup.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
        check('nothing runs past the popup\'s width', fits)
        await state(check, app, `site-info-uses-budget-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: a back arrow and the bold title "Uses from your browser", the grey sentence "Switch off anything you do not want this site to use. It can ask again." wrapping onto a second line, and two rounded rows. The first has a network icon, the title "Ethereum network (read)", the dim line "ETH_NET_0_1 · Helios (this computer)" and a switch that is on at the right, and nothing under it. The second has a network icon, the title "AI model (respond)", the dim line "LLM_0_1 · No provider yet" and a switch that is on at the right; under those two lines, aligned with the title and inside the same rounded row, the dim line "31,250 of 50,000 tokens used today" and below it the dim words "Up to", a bordered box holding "50,000" right-aligned, the dim words "tokens a day" and a small outlined button "Set" drawn dimmed because the number has not changed. Nothing follows the second row. The box and the button are whole inside the row, nothing is cut or overlapped, and the colours follow the scheme.',
          action: 'Started with a profile where the fixture page\'s site holds the AI model under a budget of 50,000 tokens with 31,250 used today and the Ethereum network, opened the page, the key and the Uses row.',
          ignore: [FIXTURE_ADDRESS]
        })
        await closeSiteInfo(app, popup)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

/** The person's switch on the Ethereum network standard, through the developer hook that edits its row as the switch does. */
async function switchEthereumNetworkOff (app: ElectronApplication): Promise<void> {
  const done = await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations?: { switchOff: (id: string, key: string) => boolean } }).__orivonDevIntegrations?.switchOff('builtin:std-ETH_NET_0_1', 'standard') ?? null)
  if (done !== true) throw new Error('the Ethereum network standard could not be switched off: run this against the e2e build (node scripts/build/build-e2e.mjs)')
}

for (const scheme of SCHEMES) {
  it(`the Uses page draws a held group of a standard the person switched off as a dim row that says so, and the other rows as before (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedWebsite })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of a standard switched off on the Uses page', async (check) => {
        await switchEthereumNetworkOff(app)
        await visit(app, chrome, `${server.origin}/`)
        const popup = await openSiteInfo(app, chrome)
        await popup.click('#uses-summary')
        await popup.waitForSelector('#uses-list')
        await popup.mouse.move(1, 1)
        const rows = await popup.locator('#uses-list .use-row').evaluateAll((list) => list.map((row) => [row.querySelector('.use-words')?.textContent ?? '', row.classList.contains('off'), row.querySelector('.use-note')?.textContent ?? null, row.querySelector('.switch')?.getAttribute('aria-checked') ?? null]))
        check(`only the Ethereum network row is dim and says it is off in Standards, its switch still on (${JSON.stringify(rows)})`, JSON.stringify(rows) === JSON.stringify([['Ethereum network (read)', true, 'Off in Standards', 'true'], ['AI model (respond)', false, null, 'true']]))
        const fits = await popup.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
        check('nothing runs past the popup\'s width', fits)
        await state(check, app, `site-info-uses-standard-off-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: a back arrow and the bold title "Uses from your browser", the grey sentence "Switch off anything you do not want this site to use. It can ask again." wrapping onto a second line, and two rounded rows. The first is drawn dimmer than the second: its network icon and its title "Ethereum network (read)" are grey and the title is not bold; under the title the dim line "ETH_NET_0_1 · Helios (this computer)" and under that the dim line "Off in Standards"; its switch is on at the right. The second row is as in the budget state: a network icon, the title "AI model (respond)", the dim line "LLM_0_1 · No provider yet", the switch on, and under them "31,250 of 50,000 tokens used today" with the box "50,000" and the Set button. Nothing is cut or overlapped, and the colours follow the scheme.',
          action: 'Started with a profile where the fixture page\'s site holds the AI model under a budget and the Ethereum network, switched the Ethereum network standard off the way the Standards switch does, then opened the page, the key and the Uses row.',
          ignore: [FIXTURE_ADDRESS]
        })
        await closeSiteInfo(app, popup)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
