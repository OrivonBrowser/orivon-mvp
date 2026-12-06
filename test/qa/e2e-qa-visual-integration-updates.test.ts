// Visual QA of what an integration's update and a change of its publisher draw: the question an update asks (only what is new,
// under the integration it belongs to, the old version kept by one button), and the card in the Available networks popup of an
// integration that waits for the person to accept who publishes its site (Review and Remove in place of the button into the
// Integrations page). Each state is audited in light and in dark, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, readChoiceDetails, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { ethOnTheIntegrationPath, noNamesOnThePath } from '../../src/main/integrations/tests/ens-row.test-helpers.js'
import { describeUpdate } from '../../src/main/integrations/update-prompt.js'
import type { UpdatePromptItem } from '../../src/main/integrations/update-prompt.js'
import type { QuestionSpec } from '../../src/main/shell/question/question-spec.js'
import { integrationCardsOf, openNetworks } from '../integrations/lifetime-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
const SITE = 'updsite.eth'
const ORIGIN = `https://${SITE}`
const ALICE = `0x${'a1'.repeat(20)}`
const BOB = `0x${'b2'.repeat(20)}`

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

let server: FixtureServer
beforeAll(async () => {
  // The update question is worded here, outside the browser, from the origin the browser reads it for: a `.eth` name is shown bare once a resolver of `.eth` is on, as it is in the running browser.
  ethOnTheIntegrationPath()
  server = await startServer((_req, res) => {
    html(res, '<!doctype html><meta charset="utf-8"><title>Fixture page</title><body style="font:16px sans-serif;margin:32px"><h1>Fixture page</h1><p>Plain content served from 127.0.0.1.</p>')
  })
})
afterAll(async () => {
  noNamesOnThePath()
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The question an update of two integrations draws: one gained a code it reads, the other the right to run in the background. */
function updateQuestion (): QuestionSpec {
  const score: UpdatePromptItem = {
    id: `${ORIGIN}#score`,
    name: 'Site score',
    type: 'web3-score',
    grants: [],
    uses: [{
      code: 'ETH_NET_0_1_READONLY',
      optional: false,
      why: 'To read the contracts a site is built on.',
      defined: true,
      official: true,
      reachesKeys: false,
      groups: [{ id: 'read', words: 'Read your Ethereum balances and contract state', risk: 2, section: 'read', reach: 'free' }],
      flags: [],
      answeredBy: [{ id: 'builtin:helios', name: 'Helios', where: 'this computer' }]
    }],
    titles: { ETH_NET_0_1_READONLY: 'Ethereum network' },
    conformance: undefined,
    facts: []
  }
  const search: UpdatePromptItem = { id: `${ORIGIN}#search`, name: 'Site search', type: 'search', grants: [{ id: 'background', risk: 6, words: 'Runs while the browser runs', optional: true }], uses: [], titles: {}, conformance: undefined, facts: [] }
  return describeUpdate({ origin: ORIGIN, score: { level: undefined, badge: { level: 3, by: 'Attila' } }, items: [score, search], asks: true }).question
}

/** The panel's card sits whole inside its own view: nothing is clipped at an edge and nothing scrolls. */
async function panelFits (panel: Page): Promise<{ fits: boolean, detail: string }> {
  const m = await panel.evaluate(() => {
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const root = document.documentElement
    return { left: card.left, top: card.top, right: window.innerWidth - card.right, bottom: window.innerHeight - card.bottom, scrolls: root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth }
  })
  return { fits: m.left >= 0 && m.top >= 0 && m.right >= 0 && m.bottom >= 0 && !m.scrolls, detail: JSON.stringify(m) }
}

const siteFiles = async (): Promise<Record<string, string>> => await withDeclaredTree({
  'index.html': '<!doctype html><meta charset="utf-8"><title>Update site</title><body>Update site</body>',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'update.site.example', name: 'Update site', version: '1.0.0', entry: 'index.html', capabilities: {}, integrations: [{ type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s' }] })
})

for (const scheme of SCHEMES) {
  it(`the update question lists only what is new under the integration it belongs to, with the old version kept by one button (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the update question', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, updateQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title names how many integrations and where they come from', said.title === `Update 2 integrations from ${SITE}?`, said.title)
        check('the message says the new version asks for more', said.message === `${SITE} has a new version of these integrations that asks for more.`, said.message)
        check('a row for the code and one for the background, and the score beside the origin', said.choices.length === 2 && said.badge === 'L3 · Attila', JSON.stringify(said))
        const reason = (await readChoiceDetails(panel)).find((row) => row.message.startsWith('Ethereum network'))
        check('the new code says the integration\'s reason as the last line under its row, quoted and led by its name', reason?.lines.at(-1) === 'Site score says: "To read the contracts a site is built on."' && reason.elements === 0, JSON.stringify(reason))
        check('the buttons are Keep the old version and Update', said.buttons.join('|') === 'Keep the old version|Update', JSON.stringify(said.buttons))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `integration-update-prompt-${scheme}`, {
          expected: `A question panel floats under the address pill. Its header names "${SITE}" and, at the right end of the same line, a small amber shield outline with "L3 · Attila". The title reads "Update 2 integrations from ${SITE}?" and the message "${SITE} has a new version of these integrations that asks for more." One dim fact line, "Web3 Score: L3 by Attila". Two rows, each with a small icon, its words and a rounded risk chip at the right: "Ethereum network (read) · answered by Helios" with the dim word "Required" under it, the integration it belongs to ("Site score"), the code "ETH_NET_0_1_READONLY" in small grey type and three more dim lines ("Read your Ethereum balances and contract state", "Answered by Helios (this computer)" and "Site score says: \"To read the contracts a site is built on.\""), and no switch; and "Runs while the browser runs" with a Medium chip, a switch that is on and the integration it belongs to ("Site search") under its words. Below the rows two buttons: Keep the old version as plain text and Update filled. Nothing is cut or overlaps.`,
          action: 'Asked the panel the question an update of two integrations draws, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Keep the old version')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Keep the old version answers with the button that cancels', (await devQuestionResults(app))[0]?.response === 0)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Available networks popup shows an integration whose site has a new publisher with Review and Remove (${scheme})`, async () => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      await runPhase('visual state of the Integrations card for a new publisher', async (check) => {
        rig = await startRig({ v1: await siteFiles() }, {})
        app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE }, scheme })
        await stubNativeDialogs(app)
        await app.evaluate((_, url) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string) }, `${ORIGIN}/`)
        await answerQuestion(app, 'Add to browser')
        expect(await waitFor(async () => await app!.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: unknown[] } }).__orivonDevIntegrationInstall.outcomes.length === 1), 90_000)).toBe(true)
        const profile = profileOf(app)
        await closeElectron(app, { keepProfile: true })
        app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: BOB }, reuse: profile, scheme })
        await stubNativeDialogs(app)
        await app.evaluate((_, origin) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { update: (origin: string) => void } }).__orivonDevIntegrationInstall.update(origin as string) }, ORIGIN)
        const popup = await openNetworks(app)
        expect(await waitFor(async () => (await integrationCardsOf(popup)).length === 1, 60_000)).toBe(true)
        const cards = await integrationCardsOf(popup)
        check('one card names the integration, what it is and why it waits', cards[0]?.name === 'Site search' && cards[0].state === 'Needs your OK: new publisher', JSON.stringify(cards))
        // The cards the build's packets add may be listed above it (a node they need is not set up in this run): the card read below is the spec's own, found by its id.
        const ownId = cards[0]?.id ?? ''
        const buttons = await popup.evaluate((id) => Array.from(document.querySelectorAll<HTMLElement>('#integrations .integration-card')).filter((card) => card.dataset['id'] === id).flatMap((card) => Array.from(card.querySelectorAll<HTMLElement>('button'))).filter((button) => button.offsetParent !== null).map((button) => button.textContent ?? ''), ownId)
        check('it offers Review and Remove, and not the button into the Integrations page', buttons.join('|') === 'Review|Remove', JSON.stringify(buttons))
        // The window is short for five groups of cards, so the popup scrolls inside itself: it is read at its end, where the group is.
        await popup.evaluate(() => { const page = document.querySelector('.page'); page?.scrollTo(0, page.scrollHeight) })
        await popup.mouse.move(1, 1)
        const seen = await popup.evaluate((id) => {
          const own = Array.from(document.querySelectorAll<HTMLElement>('#integrations .integration-card')).find((each) => each.dataset['id'] === id)
          const card = own?.getBoundingClientRect()
          const actions = own?.querySelector('.stop-actions')?.getBoundingClientRect()
          return { whole: card !== undefined && actions !== undefined && card.top >= 0 && actions.bottom <= window.innerHeight }
        }, ownId)
        check('the card and its buttons are whole inside the popup once it is scrolled to its end', seen.whole, JSON.stringify(seen))
        await state(check, app, `health-new-publisher-${scheme}`, {
          expected: 'The Available networks popup hangs under the toolbar button and is scrolled to its end, so its own scrollbar thumb sits at the bottom of the right edge. What shows is the end of the group "Integrations" ("Installed from a site, and not working now."): the last cards of the integrations the build\'s packets add, whose Ethereum node is not set up in this run, each with its name on the left, its kind in grey on the right, in bold amber-brown "Needs setup: no Ethereum node" and one small outlined button "Open in Integrations"; and under them the last card, the one this spec added: the name "Site search" on the left and "search" in grey on the right, under them in bold amber-brown "Needs your OK: new publisher", and under that two small outlined buttons side by side, "Review" in the accent colour and "Remove" in red, both whole and above the popup\'s bottom edge. The "Site search" card has no "Open in Integrations" button. Nothing overlaps and no text is cut.',
          action: 'Added a site\'s search integration, restarted the browser with the site\'s name controlled by another account, let the standing look at the site run, opened the Available networks popup from the toolbar and scrolled it to its end.',
          pointer: 'keep'
        })
      })
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
