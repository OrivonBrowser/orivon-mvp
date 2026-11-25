// Visual QA of the first-visit question of a site that declares several versions of one standard: a group the versions word
// and answer alike is one row, its tag the first code and how many more it covers, its detail naming every code and what each
// learns; and of the site-info popup's Uses page for a site that holds those groups, which lists them as the question did. The
// question is asked through the e2e build's test hook and built by the functions the browser asks with, in light and in dark,
// audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { manifestWith } from '../../src/broker/tests/index.test-helpers.js'
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import type { CodeFacts } from '../../src/main/consent/code-grant-words.js'
import { describeInstallPanel, installConsentQuestion } from '../../src/main/consent/install-consent-panel.js'
import type { QuestionSpec } from '../../src/main/shell/question/question-spec.js'
import { grantCode } from '../integrations/code-support.js'
import { closeSiteInfo, openSiteInfo, readUses, registerBareSite } from '../integrations/use-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, noNativeDialogs, panelFits, readQuestion, readSwitches, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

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

/** The first-visit question of a site that declares three versions of the IPFS standard: the groups the versions word and answer alike are one row, and the row tells each thing its versions learn. */
function mergedCodeQuestion (): QuestionSpec {
  const group = (id: string, words: string, risk: number): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words, risk, section: 'read', alreadyGranted: false })
  const groups = [group('read', 'Read files from IPFS', 2), group('store', 'Keep files on this computer through IPFS', 4)]
  const plan: CodeGrantPlan = {
    origin: 'https://bisq.eth',
    unasked: true,
    codes: ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'].map((code) => ({ code, known: true, declined: false, groups }))
  }
  const answer = { name: 'Orivon IPFS node', where: 'this computer', connection: { level: 2, by: 'Orivon' } } as const
  const files: CodeFacts = { title: 'IPFS', icon: 'code-storage', learns: { read: 'the content ids and paths the site asks for', store: 'the files the site adds' }, answeredBy: { read: answer, store: answer } }
  // The third version's read also looks up names, and the second one's store also tells where the files are kept: those rows list two learns lines.
  const factsOf = (code: string): CodeFacts => ({
    ...files,
    learns: {
      read: code === 'IPFS_0_3' ? 'the content ids, IPNS names and paths the site asks for' : 'the content ids and paths the site asks for',
      store: code === 'IPFS_0_2' ? 'the files the site adds and where it keeps them' : 'the files the site adds'
    }
  })
  const content = describeInstallPanel('https://bisq.eth', { ...manifestWith({ fs: {} }), name: 'Bisq' }, ['fs'], undefined, [], true, { plan, factsOf })
  return installConsentQuestion(content.title, content, content.detail, { level: undefined, badge: { level: 4, by: 'Attila' } })
}

for (const scheme of SCHEMES) {
  it(`the first-visit question draws one row for a group that several declared versions of a code say alike, naming every code it covers (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the first-visit question with merged code rows', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, mergedCodeQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('three rows: a permission, then the read group and the store group, each once though three versions are declared', said.choices.length === 3 && said.choices.slice(-2).join('|') === 'Read files from IPFS|Keep files on this computer through IPFS', JSON.stringify(said))
        const tags = await panel.locator('.q-choice-tag').allTextContents()
        const details = await panel.locator('.q-choice-detail').allTextContents()
        check(`the tags name the first code and how many more each row covers (${JSON.stringify(tags)})`, tags.slice(-2).join('|') === 'IPFS_0_1 +2|IPFS_0_1 +2')
        check('each merged row opens its detail with every code it covers', details.slice(-2).every((line) => line.startsWith('Covers IPFS_0_1, IPFS_0_2, IPFS_0_3\nAnswered by Orivon IPFS node')), JSON.stringify(details))
        check('each merged row tells each distinct thing its versions learn once, the first version\'s line first', details.slice(-2).map((line) => line.split('\n').filter((part) => part.startsWith('What it learns: ')).join('|')).join('/') === 'What it learns: the content ids and paths the site asks for|What it learns: the content ids, IPNS names and paths the site asks for/What it learns: the files the site adds|What it learns: the files the site adds and where it keeps them', JSON.stringify(details))
        check('every switch starts off', (await readSwitches(panel)).every((row) => !row.on), JSON.stringify(await readSwitches(panel)))
        const fit = await panelFits(panel)
        check('the card sits inside its view', fit.fits, fit.detail)
        await state(check, app, `first-visit-merged-code-rows-${scheme}`, {
          expected: 'A question panel floats under the address pill, its header naming "bisq.eth" with a small green shield "L4 \u00b7 Attila" at the right end. Under the bold "This Web3site wants to:" is a list of rows that scrolls (a thin scrollbar at its right edge). Each row has a round icon, its words and a rounded risk chip at the right end of the row, with a switch that is off. The first is the permission row "Store files in a private folder for this site on this device" (a Low chip). The second is "Read files from IPFS" (a Low chip) with, in small monospace under its words, the tag "IPFS_0_1 +2" and, in dim lines, "Covers IPFS_0_1, IPFS_0_2, IPFS_0_3", then "Answered by Orivon IPFS node (this computer) \u00b7 Integration L2 \u00b7 Orivon" and two "What it learns" lines, "the content ids and paths the site asks for" and "the content ids, IPNS names and paths the site asks for". The third row, "Keep files on this computer through IPFS", begins below and is cut by the list\'s own edge. Under the list, grey text says the permissions were asked for together and says what the site claims to be. The buttons read Close and Grant all. Nothing else is cut or overlapped.',
          action: 'Asked the panel the question a first visit draws for a site that declares three versions of one standard, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await panel.locator('.q-choice-list').evaluate((list) => { list.scrollTop = list.scrollHeight })
        const bottom = await panel.evaluate(() => { const list = document.querySelector('.q-choice-list') as HTMLElement; return list.scrollTop + list.clientHeight >= list.scrollHeight - 1 })
        check('scrolling the rows to the end shows the last row, and the buttons stay in view', bottom && (await panelFits(panel)).fits)
        await state(check, app, `first-visit-merged-code-rows-scrolled-${scheme}`, {
          expected: 'The same panel with its list of rows scrolled to the end. The rows now in view are the end of "Read files from IPFS" and then "Keep files on this computer through IPFS" (a storage icon, a Medium chip, a switch that is off) with the tag "IPFS_0_1 +2", the dim line "Covers IPFS_0_1, IPFS_0_2, IPFS_0_3", then "Answered by Orivon IPFS node (this computer) \u00b7 Integration L2 \u00b7 Orivon" and two "What it learns" lines, "the files the site adds" and "the files the site adds and where it keeps them". The header, the grey text under the list and the buttons Close and Grant all are where they were. Nothing is cut or overlapped.',
          action: 'Scrolled the rows of the same question to the end.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Close')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

for (const scheme of SCHEMES) {
  it(`the site info popup lists the groups several versions of a code were granted as one row, naming every code it covers (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the Uses page with merged rows', async (check) => {
        // The site holds the read group of three versions and the store group of two, as a first visit that declared them leaves it.
        await registerBareSite(app, server.origin, 'visual-merged-held-rows')
        for (const [code, groups] of [['IPFS_0_1', ['read', 'store']], ['IPFS_0_2', ['read', 'store']], ['IPFS_0_3', ['read']]] as const) await grantCode(app, server.origin, code, groups)
        await visit(app, chrome, `${server.origin}/`)
        const popup = await openSiteInfo(app, chrome)
        check('the main page counts the two rows, not the five groups', await popup.locator('#uses-summary').textContent() === 'Uses 2 things from your browser', await popup.locator('#uses-summary').textContent() ?? '')
        await popup.click('#uses-summary')
        await popup.waitForSelector('#uses-list')
        await popup.mouse.move(1, 1)
        const rows = await readUses(popup)
        check(`one row for each group, its tag the first code and how many more it covers (${JSON.stringify(rows.map((row) => [row.words, row.tag]))})`, rows.map((row) => `${row.words}|${row.tag}`).join('/') === 'IPFS (read)|IPFS_0_1 +2/IPFS (store)|IPFS_0_1 +1')
        const tips = await popup.locator('#uses-list .use-row').evaluateAll((list) => list.map((row) => row.getAttribute('title') ?? ''))
        check(`each names every code it covers in its detail (${JSON.stringify(tips.map((tip) => tip.split('\n')[0]))})`, tips.map((tip) => tip.split('\n')[0]).join('/') === 'Covers IPFS_0_1, IPFS_0_2, IPFS_0_3/Covers IPFS_0_1, IPFS_0_2')
        await state(check, app, `site-info-uses-merged-rows-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: a back arrow and the bold title "Uses from your browser", the grey sentence "Switch off anything you do not want this site to use. It can ask again.", then two rounded rows each with a storage icon and a switch that is on at the right. The first is "IPFS (read)" with, in small monospace under it, the tag "IPFS_0_1 +2" and the name of who answers it. The second is "IPFS (store)" with the tag "IPFS_0_1 +1" and the same kind of line. No row says IPFS_0_2 or IPFS_0_3 alone, and no group is listed twice. Nothing is cut off or overlaps.',
          action: 'Held the read group of three versions of the IPFS standard and the store group of two, as the developer-only grant hook leaves them, opened the key and pressed the Uses row.',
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
