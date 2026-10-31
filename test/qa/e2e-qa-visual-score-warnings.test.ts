// Visual QA of what a Web3 Score provider's warning adds: the red line under the glance of the site info header, the red sign on the
// Web3 mark, the Warnings list and the Security line of the Web3 Score page, and the red fact line of the code-grant question. In
// light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { selfSigned } from '../support/self-signed.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { startSite } from '../web3/score-provider-support.js'
import { seedProviders, startProvider } from '../integrations/score-providers-support.js'
import { closeSiteInfo, openSiteInfo } from '../integrations/use-support.js'
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import { codeGrantQuestion, describeCodeGrant } from '../../src/main/consent/code-grant-words.js'
import type { CodeFacts } from '../../src/main/consent/code-grant-words.js'
import type { QuestionSpec } from '../../src/main/shell/question/question-spec.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The key popup's title names the fixture site's random port. */
const POPUP_ORIGIN: Rect = { x: 224, y: 86, width: 370, height: 22 }
/** The Web3 Score page's line that names the provider's address, where its random port is: below the warnings, then at the top once the page is scrolled to its end. */
const PROVIDER_URL: Rect = { x: 224, y: 593, width: 370, height: 22 }
const PROVIDER_URL_SCROLLED: Rect = { x: 224, y: 94, width: 370, height: 22 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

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

/** Whether the text of `selector` is drawn red: its red channel well above the other two, in either colour scheme. */
async function isRed (page: Page, selector: string): Promise<boolean> {
  return await page.evaluate((target) => {
    const el = document.querySelector(target)
    const [r = 0, g = 0, b = 0] = (el === null ? '' : getComputedStyle(el).color).match(/\d+/g)?.map(Number) ?? []
    return r > g + 60 && r > b + 60
  }, selector)
}

/** The question `orivon.use` asks for the Ethereum network, built by the function the browser asks with; the asker's score names `warnings`. */
function warnedQuestion (warnings: NonNullable<Parameters<typeof codeGrantQuestion>[2]['warnings']>): QuestionSpec {
  const group = (id: string, words: string, risk: number): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words, risk, section: 'read', alreadyGranted: false })
  const plan: CodeGrantPlan = {
    origin: 'https://bisq.eth',
    unasked: true,
    codes: [{ code: 'ETH_NET_0_1', known: true, declined: false, groups: [group('read', 'Read your Ethereum balances and contract state', 2), group('broadcast', 'Send transactions you have signed', 8)] }]
  }
  const answered = { name: 'Helios', where: 'this computer', connection: { level: 2, by: 'Orivon' } } as const
  const facts: CodeFacts = {
    title: 'Ethereum network',
    icon: 'code-network',
    learns: { read: 'the addresses and contracts this site asks about', broadcast: 'the transactions you send' },
    answeredBy: { read: answered, broadcast: answered }
  }
  const softening = { enabled: true, firstPriorityLevel4: true, anyWarning: warnings.length > 0 }
  return codeGrantQuestion('bisq.eth', describeCodeGrant('bisq.eth', plan, () => facts, softening), { level: undefined, badge: { level: 4, by: 'Attila' }, warnings }, [])
}

for (const scheme of SCHEMES) {
  it(`the code-grant question leads with a red line when a provider warns about the asker, and its rows are not softened (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the code-grant question for a warned site', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, warnedQuestion([{ by: 'Kann', kind: 'phishing' }, { by: 'Mira', kind: 'drainer' }]))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the first fact is the warning, naming the provider and the kind and counting the other', said.facts[0] === 'Warning from Kann: phishing (+1 more)', JSON.stringify(said.facts))
        check('the rows read High and Low, the broadest first: a warned site\'s request is never softened', said.risks.join('|') === 'High|Low', said.risks.join('|'))
        check('the warning is drawn in red', await isRed(panel, '.q .q-fact-warning'))
        await state(check, app, `use-prompt-warned-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its header names "bisq.eth" with a small green shield and "L4 · Attila". Under the title and message a line of bold red-brown text (pale red text in the dark scheme) reads "Warning from Kann: phishing (+1 more)", and below it two rows: the first, "Send transactions you have signed", with a red "High" chip, the second, "Read your Ethereum balances and contract state", with a grey "Low" chip, and a bold red line above the buttons saying to press Only this time or Allow on this site twice. The two rows scroll inside the panel (a thin scrollbar at their right), so the last line of the second row is cut by the lower edge of the list; the buttons are whole. Nothing says a row was shown as Medium and nothing overlaps.',
          action: 'Asked the panel the question orivon.use draws for a site two providers warn about, with a high-risk row, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

/** A page two providers warn about: the first of phishing, the second of a drainer, and the second also rates its Security lowest. */
const WARNED_PAGE = 'sha256:' + '8c'.repeat(32)

for (const scheme of SCHEMES) {
  it(`the site info header and the Web3 Score page carry a red warning from a provider, and the Security level that is lowest (${scheme})`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-score-warning-visual-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const providers = [
      await startProvider(tls, 'Orion', { [WARNED_PAGE]: { level: 4, warnings: [{ kind: 'phishing', note: 'Copies a wallet login page.' }], security: { level: 3 } } }),
      await startProvider(tls, 'Kann', { [WARNED_PAGE]: { level: 4, warnings: [{ kind: 'drainer' }], security: { level: 2, note: 'Unaudited admin key.' } } })
    ]
    const site = await startSite('Warned fixture', WARNED_PAGE)
    const { app, chrome } = await launchShell({
      scheme,
      args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
      env: { ORIVON_DEV_ORIGINS: '1' },
      seedProfile: (profile: string) => { seedProviders(profile, providers, ['Orion', 'Kann']) }
    })
    try {
      await runPhase('visual states of a page two providers warn about', async (check) => {
        await visit(app, chrome, `http://127.0.0.1:${String(site.port)}/`)
        check('the shield paints the first provider\'s Level 4', await waitFor(async () => await chrome.evaluate(() => document.querySelector('#web3-score-btn .web3-shield')?.getAttribute('data-level') === '4')))
        check('the Web3 mark carries the warning sign', await waitFor(async () => await chrome.evaluate(() => document.querySelector('#web3-mark')?.hasAttribute('data-warned') === true)))
        const popup = await openSiteInfo(app, chrome)
        await popup.waitForSelector('#main-page .connection-warning')
        check('the header line names the first warning and counts the other', await popup.locator('#main-page .connection-warning').textContent() === 'Warning from Orion: phishing (+1 more)')
        check('and is drawn in red', await isRed(popup, '#main-page .connection-warning'))
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-score-warning-${scheme}`, {
          expected: 'The key popup over a page rated Level 4 by two providers. The connection row has its glance line under "Connection is not secure" (the page is plain http) and, under that, a small chip of pale red with dark red bold text (light red text on dark red in the dark scheme) reading "Warning from Orion: phishing (+1 more)", left-aligned and not stretched across the row. The shield is green and the glance does not mention a disagreement. At the right end of the address pill the Web3 mark still reads Web3 and is followed by a small red round sign with a white exclamation mark.',
          action: 'Installed two Web3 Score providers that both rate one page Level 4 and warn about it, visited the page in developer mode and opened the key.',
          ignore: [FIXTURE_ADDRESS, POPUP_ORIGIN]
        })
        await popup.click('.connection-row')
        await popup.waitForSelector('.warning-list')
        await popup.mouse.move(1, 1)
        const security = await popup.locator('.security-line').textContent()
        check('the page lists both warnings, each named', (await popup.locator('.warning-text').allTextContents()).join('|') === 'Warning from Orion: phishing|Warning from Kann: wallet drainer')
        check('and names the lowest Security level and who gave it', security === 'Security: Level 2 (lowest, from Kann)', security ?? '')
        await state(check, app, `site-info-score-warning-page-${scheme}`, {
          expected: 'The Web3 Score page opens with the back arrow and the title "Web3 Score", the small grey heading "WARNINGS" and two rounded rows in pale red (dark red in the dark scheme) with bold dark red text: "Warning from Orion: phishing" with the line "Copies a wallet login page." under it in small type, and "Warning from Kann: wallet drainer". A rule, then the heading "WEBSITE LEVEL 4" with its four rungs L1 to L4, then the indigo Developer mode note, the "Observed by this browser" lines and, at the popup\'s lower edge (a little above the window\'s), the line "Security: Level 2 (lowest, from Kann)" with "Unaudited admin key." under it; the popup is as tall as the window allows and its scrollbar is at the right edge. Nothing overlaps and nothing scrolls sideways.',
          action: 'Pressed the connection row to open the Web3 Score page.',
          ignore: [FIXTURE_ADDRESS, PROVIDER_URL]
        })
        await popup.locator('.security-line').evaluate((line) => { line.scrollIntoView({ block: 'start' }) })
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-score-warning-security-${scheme}`, {
          expected: 'The Web3 Score page scrolled to its end, the popup as tall as the window allows: the "Observed by this browser" lines at the top, then "Security: Level 2 (lowest, from Kann)" with "Unaudited admin key." under it in small grey type, a rule, the small grey heading "EVERY PROVIDER" and two rounded rows, Orion with a small "first" tag and Kann, each saying Level 4 with a green shield, then a rule and the Delivery level D1 section: the D1 row marked in red, D2 and D3 in grey, the line that D3 needs fetching peer-to-peer, and under a rule the DDOC, Connections and Operations rows and the last line "Observed by this browser, never guaranteed." whole above the lower edge of the popup. Nothing overlaps and nothing scrolls sideways.',
          action: 'Scrolled the Web3 Score page to its Security line.',
          ignore: [FIXTURE_ADDRESS, PROVIDER_URL_SCROLLED]
        })
        await closeSiteInfo(app, popup)
      })
    } finally {
      await closeElectron(app)
      for (const { server: provider } of [...providers, site]) await new Promise<void>((resolve) => { provider.close(() => { resolve() }) })
      rmSync(dir, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
