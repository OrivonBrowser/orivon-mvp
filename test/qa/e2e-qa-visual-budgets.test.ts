// Visual QA of the daily budget of a metered group where the person sees and sets it, each state in light and in dark, audited,
// compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists
// them): the question a site's first ask of the AI model draws, with the budget in tokens and a box to change it, and the one a site's ask
// of a code an integration answers draws, with what the site may spend through it; a site's row
// in Settings > Web3sites with its daily limit; the page of an integration that holds the same group, with the day's use
// against its budget; and the panel of a site that spends that group through the integration, with its line under "Daily limits" in the
// state a question left it (the share it is held to, and the words that say nobody set it) and after the person has set a number.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { localDay } from '../../src/broker/grants/meter-ledger.js'
import { nodeCodeGrantStorage } from '../../src/broker/grants/node-code-grant-storage.js'
import { nodeMeterStorage } from '../../src/broker/grants/node-meter-storage.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import { codeGrantQuestion, describeCodeGrant } from '../../src/main/consent/code-grant-words.js'
import type { CodeFacts } from '../../src/main/consent/code-grant-words.js'
import type { Integration } from '../../src/contracts/index.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, SITE, describeBuiltIns, entryPath, installedRow, openIntegrations, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../support/qa-visual.js'
import { askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, readAmounts, readQuestion, stubNativeDialogs, typeAmount, waitQuestion, answerQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openWeb3site } from '../support/web3sites-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { grantCode } from '../integrations/code-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

/** The loopback site the Settings state is about, at a port no other state uses. */
const BUDGET_SITE = 'http://127.0.0.1:47641'
/** The loopback site that holds the bitcoin price the integration answers, and has spent a part of the day through it. */
const THROUGH_SITE = 'http://127.0.0.1:47642'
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

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, parked?: Page): Promise<void> {
  await prepareWindow(app)
  if (parked !== undefined) await parked.mouse.move(1180, 300)
  checkState(check, await captureState(app, name, spec))
}

/** The question a site's first ask of the AI model draws, built by the functions the browser asks with: one row, on, with the budget a site starts from. */
function modelQuestion (): ReturnType<typeof codeGrantQuestion> {
  const plan: CodeGrantPlan = {
    origin: 'https://chat.eth',
    unasked: true,
    codes: [{ code: LLM, known: true, declined: false, groups: [{ id: 'respond', words: 'Use your AI model', risk: 5, section: 'read', alreadyGranted: false }] }]
  }
  const facts: CodeFacts = {
    title: 'AI model',
    icon: 'code-network',
    learns: { respond: 'what you ask it, and the answers it gives' },
    answeredBy: { respond: { name: 'Your AI model', where: 'a service you connected', connection: { level: 2, by: 'Orivon' } } },
    meters: { respond: 'tokens' }
  }
  const softening = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
  return codeGrantQuestion('chat.eth', describeCodeGrant('chat.eth', plan, () => facts, softening, 'site'), { level: undefined, badge: { level: 4, by: 'Attila' } }, [])
}

/** The question a site's ask of a code that an installed integration answers by spending the AI model draws: one row, on, and the box for what the site may spend through that integration. */
function throughQuestion (): ReturnType<typeof codeGrantQuestion> {
  const plan: CodeGrantPlan = {
    origin: 'https://chat.eth',
    unasked: true,
    codes: [{ code: 'SUMMARY_0_1', known: true, declined: false, groups: [{ id: 'summarise', words: 'Summarise what you read', risk: 3, section: 'read', alreadyGranted: false }] }]
  }
  const facts: CodeFacts = {
    title: 'Summaries',
    icon: 'code-network',
    learns: { summarise: 'the text you ask it to summarise' },
    answeredBy: { summarise: { name: 'Summary desk', where: 'a hidden page of an app', connection: { level: 2, by: 'Orivon' } } },
    meters: {},
    through: { summarise: { code: LLM, group: 'respond', unit: 'tokens', holderBudget: 200_000, name: 'Summary desk' } }
  }
  const softening = { enabled: true, firstPriorityLevel4: false, anyWarning: false }
  return codeGrantQuestion('chat.eth', describeCodeGrant('chat.eth', plan, () => facts, softening, 'site'), { level: undefined, badge: { level: 4, by: 'Attila' } }, [])
}

/** An installed integration that uses the AI model, with the group granted under a budget and a part of the day's budget already used. */
const DESK: Integration = { type: 'network-node', id: 'desk', name: 'Summary desk', codes: [CODE], background: true, uses: [{ code: LLM, why: 'Summarises the prices it reads' }] }

function seedDesk (dir: string): void {
  seedInstalled(dir, [installedRow(DESK, CODE)], [], ALL_BUILT_INS)
  seedGrant(dir, DESK, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }], uses: [{ code: LLM, groups: ['respond'] }] })
  const principal = integrationPrincipal(SITE, DESK.id) ?? ''
  nodeCodeGrantStorage(dir).write(principal, [{ code: LLM, group: 'respond', grantedAt: Date.UTC(2026, 9, 3), askedAtInstall: true, dailyBudget: 50_000 }])
  const day = localDay(Date.now())
  nodeMeterStorage(dir).write(principal, [
    { code: LLM, group: 'respond', day, used: 31_250 },
    { code: LLM, group: 'respond', day, used: 12_000, root: originHash(THROUGH_SITE) }
  ])
}

for (const scheme of SCHEMES) {
  it(`the question for the AI model says the daily budget and offers a box to change it, and Settings and the integration's page show the limit (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedDesk })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the daily budget', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, modelQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        check('the row starts from 200,000 tokens a day', JSON.stringify((await readAmounts(panel)).map((amount) => [amount.before, amount.value, amount.after])) === JSON.stringify([['Up to', '200,000', 'tokens a day']]), JSON.stringify(await readAmounts(panel)))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `budget-question-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its header names "chat.eth" with a small green shield "L4 · Attila" at the right end. The title reads "chat.eth wants to use your AI model" and one row is switched on: "Use your AI model" with a risk chip, the tag "LLM_0_1", the lines "Answered by Your AI model (a service you connected) · Integration L2 · Orivon" and "What it learns: what you ask it, and the answers it gives", and under them one line of small text "Up to [200,000] tokens a day" where the number sits in a bordered box the width of its digits and the words before and after it are muted. The box reads as an editable field, not as a button. Under the row the three buttons "Not now", "Only this time" and "Allow on this site". Nothing is cut or overlapped.',
          action: 'Asked the panel the question orivon.use draws for a site that asks for the AI model, with the budget its row starts from, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        check('a number over the ceiling is put back to it', await typeAmount(panel, 'r0', '5,000,000,000') === '1,000,000,000')
        await typeAmount(panel, 'r0', '50,000')
        await answerQuestion(app, 'Allow on this site')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('the answer names the number the person left in the box', JSON.stringify((await devQuestionResults(app))[0]?.amounts) === JSON.stringify({ r0: 50_000 }), JSON.stringify((await devQuestionResults(app))[0]))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)

        await askDevQuestion(app, throughQuestion())
        const through = await waitQuestion(app)
        await through.waitForSelector('.q:not(.arming)')
        check('the row starts from 100,000 tokens a day through the integration, named as it is installed', JSON.stringify((await readAmounts(through)).map((amount) => [amount.before, amount.value, amount.after])) === JSON.stringify([['Up to', '100,000', 'tokens a day through Summary desk']]), JSON.stringify(await readAmounts(through)))
        const throughFit = await panelFits(through)
        check('the card sits inside its view, uncut and unscrolled', throughFit.fits, throughFit.detail)
        await state(check, app, `budget-question-through-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its header names "chat.eth" with a small green shield "L4 · Attila" at the right end. The title reads "chat.eth wants to use your Summaries" and one row is switched on: "Summarise what you read" with a risk chip, the tag "SUMMARY_0_1", the lines "Answered by Summary desk (a hidden page of an app) · Integration L2 · Orivon" and "What it learns: the text you ask it to summarise", and under them small text: "Up to [100,000]" where the number sits in a bordered box the width of its digits, and on the line below it, left-aligned with "Up to", "tokens a day through Summary desk" (the words after a box are one piece that wraps under it when it does not fit beside it). Both lines sit inside the card. Under the row the three buttons "Not now", "Only this time" and "Allow on this site". Nothing is cut or overlapped.',
          action: 'Asked the panel the question orivon.use draws for a site that asks for a code an installed integration answers by spending the AI model, with the figure its row starts from, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await typeAmount(through, 'r0', '25,000')
        await answerQuestion(app, 'Allow on this site')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 2)).toBe(true)
        check('the answer names the figure the person left in the box', JSON.stringify((await devQuestionResults(app))[1]?.amounts) === JSON.stringify({ r0: 25_000 }), JSON.stringify((await devQuestionResults(app))[1]))

        await devGrant(app, grantRequest(BUDGET_SITE, manifestOf('app.orivon.budgets-visual.site', 'Chat site')))
        await grantCode(app, BUDGET_SITE, LLM, ['respond'], { respond: 50_000 })
        const settings = await openSettings(app, chrome, '/apps')
        await settings.waitForSelector('li.w3s-site')
        const open = await openWeb3site(settings, 'Chat site')
        await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
        await settings.evaluate(() => { document.querySelector('.w3s-limits')?.scrollIntoView({ block: 'center' }) })
        check('the site\'s panel lists its daily limit', await open.locator('.w3s-limits li.budget').count() === 1 && (await open.locator('.budget-use').textContent()) === '0 of 50,000 tokens used today', String(await open.locator('.budget-use').textContent()))
        await state(check, app, `budget-settings-site-${scheme}`, {
          expected: 'orivon://settings/apps with the row "Chat site" open. In its panel, under the "Permissions" list, a heading "Daily limits" and one line, aligned with the heading and the permission above it: on the left "AI model (respond)" over the muted line "0 of 50,000 tokens used today"; on the right the muted words "Up to", a bordered box holding "50,000", the muted words "tokens a day" and a small button "Set" drawn dimmed because the number has not changed. The line is whole inside the panel, nothing is cut, and the colours follow the scheme.',
          action: 'Registered a loopback site, gave it the AI model group under a budget of 50,000 tokens, opened orivon://settings/apps and opened its row.'
        }, settings)

        await describeBuiltIns(app, ALL_BUILT_INS)
        const entry = await openIntegrations(app, chrome, entryPath(`${SITE}#desk`))
        await entry.waitForSelector('#section-uses li.budget')
        check('the integration lists its daily limit with the day\'s use', await entry.locator('#section-uses li.budget .budget-use').textContent() === '31,250 of 50,000 tokens used today', String(await entry.locator('#section-uses li.budget .budget-use').textContent()))
        await entry.locator('#section-uses li.budget').evaluate((row) => { row.scrollIntoView({ block: 'center' }) })
        await state(check, app, `budget-integration-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the page of "Summary desk". No section headed "Daily limits" stands on the page: the limit is under the use it meters. "Uses from your browser" is a card of the wide column, its heading in capital letters in the condensed face, with its dim intro line and one rounded row in a well coloured as the site-info popup is, "AI model (respond)" with a small grey "Required" chip at the right end and no switch, "LLM_0_1 · No provider yet" in dim small type under it and the muted reason "Summarises the prices it reads" under that. Under the reason, aligned with the words, stand the muted line "31,250 of 50,000 tokens used today" and, below it, the muted words "Up to", a bordered box holding "50,000", the muted words "tokens a day" and a small dimmed button "Set". The row has the box, heading and spacing of the rows of "What it may do" above it, and nothing is cut or overlapped.',
          action: 'Started with an installed network node that uses the AI model, a grant of its respond group under a budget of 50,000 tokens and 31,250 tokens counted today, and opened its page.'
        }, entry)

        await devGrant(app, grantRequest(THROUGH_SITE, manifestOf('app.orivon.budgets-visual.summary', 'Summary site')))
        await grantCode(app, THROUGH_SITE, CODE, ['read'])
        const again = await openSettings(app, chrome, '/apps')
        await again.reload()
        await again.waitForSelector('li.w3s-site')
        const summary = await openWeb3site(again, 'Summary site')
        const line = summary.locator('.w3s-limits li.budget')
        await line.waitFor()
        const settle = async (): Promise<void> => {
          await again.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
          // The page below the section keeps drawing for a moment, so one scroll can leave the section off centre by a few lines: scroll again until its top stays where it is.
          await summary.locator('.w3s-limits').evaluate(async (section) => {
            let last = Number.NaN
            for (let attempt = 0; attempt < 20; attempt++) {
              section.scrollIntoView({ block: 'center' })
              await new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve() }) }) })
              const top = Math.round(section.getBoundingClientRect().top)
              if (top === last) return
              last = top
            }
          })
        }
        check('the site lists one line through the integration, named as it is installed', await line.count() === 1 && await line.locator('.budget-words').textContent() === 'AI model (respond) through Summary desk', String(await line.locator('.budget-words').textContent()))
        check('it states the day\'s use through the integration against the share the site is held to', await line.locator('.budget-use').textContent() === '12,000 of 25,000 tokens used today', String(await line.locator('.budget-use').textContent()))
        check('and says that nobody set the figure', await line.locator('.budget-note').textContent() === 'You have not set a limit for this site: it is held to half of the integration\'s daily limit.', String(await line.locator('.budget-note').textContent()))
        check('the box holds the share, and Set waits for a different number', await line.locator('.budget-input').inputValue() === '25,000' && await line.getByRole('button', { name: /^Set the daily limit/ }).isDisabled())
        await settle()
        await state(check, app, `budget-settings-site-through-${scheme}`, {
          expected: 'orivon://settings/apps with the row "Summary site" open. In its panel, under the "Permissions" list, a heading "Daily limits" and one line aligned with the heading: on the left "AI model (respond) through Summary desk" over the muted line "12,000 of 25,000 tokens used today" and under it one more muted line, "You have not set a limit for this site: it is held to half of the integration\'s daily limit."; on the right the muted words "Up to", a bordered box holding "25,000", the muted words "tokens a day" and a small button "Set" drawn dimmed because the number has not changed. The line is whole inside the panel, the long name does not push the box out of it, nothing is cut or overlapped, and the colours follow the scheme.',
          action: 'Registered a second loopback site, gave it the bitcoin price group an installed integration answers, counted 12,000 tokens it spent through that integration today with no figure set in a question, opened orivon://settings/apps and opened its row.'
        }, again)

        await line.locator('.budget-input').fill('20,000')
        await line.getByRole('button', { name: /^Set the daily limit/ }).click()
        check('a figure set there is read back against the use, with the words about the share gone', await waitFor(async () => await line.locator('.budget-use').textContent() === '12,000 of 20,000 tokens used today' && await line.locator('.budget-note').count() === 0))
        await settle()
        await state(check, app, `budget-settings-site-through-set-${scheme}`, {
          expected: 'The same row "Summary site" in orivon://settings/apps. Its line "AI model (respond) through Summary desk" now has one muted line under it, "12,000 of 20,000 tokens used today", and no line about the limit not being set. On the right the box holds "20,000" and the button "Set" is drawn dimmed again, because the number is the one held. Nothing is cut or overlapped, and the colours follow the scheme.',
          action: 'Typed 20,000 into the box of that line and pressed Set.'
        }, again)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
